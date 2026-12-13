use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard};

use aes::cipher::BlockCipherEncrypt;
use aes::{Aes128, Aes192, Aes256};

use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{ChaCha20Poly1305, Key, Nonce};
use ed25519_dalek::{Signature, Signer, SigningKey, Verifier, VerifyingKey};
use ghash::GHash;
use ghash::universal_hash::UniversalHash;
use x25519_dalek::{PublicKey, StaticSecret};
use zeroize::{Zeroize, Zeroizing};

struct Entry {
    bytes: Zeroizing<Vec<u8>>,
    extractable: bool,
    refs: usize,
}

#[derive(Default)]
struct Store {
    next: u64,
    keys: HashMap<u64, Entry>,
    seal: Option<Zeroizing<[u8; 32]>>,
}

static STORE: Mutex<Option<Store>> = Mutex::new(None);

const SEALED: u8 = 1;
const NONCE: usize = 12;

fn store() -> MutexGuard<'static, Option<Store>> {
    let mut guard = STORE
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    if guard.is_none() {
        *guard = Some(Store::default());
    }
    guard
}

fn with_store<T>(body: impl FnOnce(&mut Store) -> T) -> T {
    let mut guard = store();
    body(guard.as_mut().expect("store"))
}

pub fn insert(bytes: Zeroizing<Vec<u8>>, extractable: bool) -> u64 {
    with_store(|store| {
        store.next += 1;
        let id = store.next;
        store.keys.insert(
            id,
            Entry {
                bytes,
                extractable,
                refs: 1,
            },
        );
        id
    })
}

pub fn read(handle: u64) -> Option<Zeroizing<Vec<u8>>> {
    with_store(|store| store.keys.get(&handle).map(|entry| entry.bytes.clone()))
}

pub fn is_extractable(handle: u64) -> Option<bool> {
    with_store(|store| store.keys.get(&handle).map(|entry| entry.extractable))
}

pub fn retain(handle: u64) {
    with_store(|store| {
        if let Some(entry) = store.keys.get_mut(&handle) {
            entry.refs += 1;
        }
    });
}

pub fn release(handle: u64) {
    with_store(|store| {
        let Some(entry) = store.keys.get_mut(&handle) else {
            return;
        };
        entry.refs -= 1;
        if entry.refs == 0 {
            store.keys.remove(&handle);
        }
    });
}

pub fn random(length: usize) -> Option<Zeroizing<Vec<u8>>> {
    let mut bytes = Zeroizing::new(vec![0; length]);
    getrandom::fill(&mut bytes).ok()?;
    Some(bytes)
}

fn seal_key(store: &mut Store) -> Option<Zeroizing<[u8; 32]>> {
    if store.seal.is_none() {
        let mut key = Zeroizing::new([0; 32]);
        getrandom::fill(key.as_mut()).ok()?;
        store.seal = Some(key);
    }
    store.seal.clone()
}

pub fn set_seal_key(key: [u8; 32]) {
    with_store(|store| store.seal = Some(Zeroizing::new(key)));
}

pub fn seal(handle: u64) -> Option<Vec<u8>> {
    let (key, mut plain) = with_store(|store| {
        let entry = store.keys.get(&handle)?;
        let mut plain = Zeroizing::new(Vec::with_capacity(entry.bytes.len() + 1));
        plain.push(u8::from(entry.extractable));
        plain.extend_from_slice(&entry.bytes);
        Some((seal_key(store)?, plain))
    })?;
    let mut nonce = [0; NONCE];
    getrandom::fill(&mut nonce).ok()?;
    let cipher = ChaCha20Poly1305::new(&Key::from(*key));
    let sealed = cipher
        .encrypt(
            &Nonce::from(nonce),
            Payload {
                msg: &plain,
                aad: &[SEALED],
            },
        )
        .ok();
    plain.zeroize();
    let mut out = vec![SEALED];
    out.extend_from_slice(&nonce);
    out.extend_from_slice(&sealed?);
    Some(out)
}

pub fn unseal(sealed: &[u8]) -> Option<u64> {
    if sealed.len() < 1 + NONCE || sealed[0] != SEALED {
        return None;
    }
    let key = with_store(seal_key)?;
    let cipher = ChaCha20Poly1305::new(&Key::from(*key));
    let plain = Zeroizing::new(
        cipher
            .decrypt(
                &Nonce::try_from(&sealed[1..=NONCE]).ok()?,
                Payload {
                    msg: &sealed[1 + NONCE..],
                    aad: &[SEALED],
                },
            )
            .ok()?,
    );
    let (&flag, bytes) = plain.split_first()?;
    Some(insert(Zeroizing::new(bytes.to_vec()), flag == 1))
}

fn seed(handle: u64) -> Option<Zeroizing<[u8; 32]>> {
    let bytes = read(handle)?;
    let seed: [u8; 32] = bytes.as_slice().try_into().ok()?;
    Some(Zeroizing::new(seed))
}

pub fn ed25519_public(handle: u64) -> Option<[u8; 32]> {
    let key = SigningKey::from_bytes(&*seed(handle)?);
    Some(key.verifying_key().to_bytes())
}

pub fn ed25519_sign(handle: u64, message: &[u8]) -> Option<[u8; 64]> {
    let key = SigningKey::from_bytes(&*seed(handle)?);
    Some(key.sign(message).to_bytes())
}

pub fn ed25519_verify(public: &[u8; 32], message: &[u8], signature: &[u8; 64]) -> bool {
    let Ok(key) = VerifyingKey::from_bytes(public) else {
        return false;
    };
    key.verify(message, &Signature::from_bytes(signature))
        .is_ok()
}

pub fn x25519_public(handle: u64) -> Option<[u8; 32]> {
    let secret = StaticSecret::from(*seed(handle)?);
    Some(PublicKey::from(&secret).to_bytes())
}

pub fn x25519_derive(handle: u64, peer: &[u8; 32]) -> Option<Zeroizing<[u8; 32]>> {
    let secret = StaticSecret::from(*seed(handle)?);
    let shared = secret.diffie_hellman(&PublicKey::from(*peer));
    if !shared.was_contributory() {
        return None;
    }
    Some(Zeroizing::new(shared.to_bytes()))
}

macro_rules! kem {
    ($name:ident, $kind:ty) => {
        mod $name {
            use ml_kem::{Decapsulate, KeyExport};
            use zeroize::Zeroizing;

            type Private = ml_kem::DecapsulationKey<$kind>;

            fn private(seed: &[u8]) -> Option<Private> {
                Some(Private::from_seed(ml_kem::Seed::try_from(seed).ok()?))
            }

            pub fn public(seed: &[u8]) -> Option<Vec<u8>> {
                Some(private(seed)?.encapsulation_key().to_bytes().to_vec())
            }

            pub fn encapsulate(
                public: &[u8],
                m: &[u8; 32],
            ) -> Option<(Vec<u8>, Zeroizing<[u8; 32]>)> {
                let key = ml_kem::EncapsulationKey::<$kind>::new(public.try_into().ok()?).ok()?;
                let (ciphertext, shared) = key.encapsulate_deterministic(&(*m).into());
                Some((ciphertext.to_vec(), Zeroizing::new(shared.into())))
            }

            pub fn decapsulate(seed: &[u8], ciphertext: &[u8]) -> Option<Zeroizing<[u8; 32]>> {
                let shared = private(seed)?.decapsulate(ciphertext.try_into().ok()?);
                Some(Zeroizing::new(shared.into()))
            }
        }
    };
}

kem!(kem768, ml_kem::MlKem768);
kem!(kem1024, ml_kem::MlKem1024);

pub fn ml_kem_public(level: u32, handle: u64) -> Option<Vec<u8>> {
    let seed = read(handle)?;
    match level {
        768 => kem768::public(&seed),
        1024 => kem1024::public(&seed),
        _ => None,
    }
}

pub fn ml_kem_encapsulate(level: u32, public: &[u8]) -> Option<(Vec<u8>, Zeroizing<[u8; 32]>)> {
    let m = random(32)?;
    let m: &[u8; 32] = m.as_slice().try_into().ok()?;
    match level {
        768 => kem768::encapsulate(public, m),
        1024 => kem1024::encapsulate(public, m),
        _ => None,
    }
}

pub fn ml_kem_decapsulate(
    level: u32,
    handle: u64,
    ciphertext: &[u8],
) -> Option<Zeroizing<[u8; 32]>> {
    let seed = read(handle)?;
    match level {
        768 => kem768::decapsulate(&seed, ciphertext),
        1024 => kem1024::decapsulate(&seed, ciphertext),
        _ => None,
    }
}

fn dsa_public<P: ml_dsa::MlDsaParams>(seed: &[u8; 32]) -> Vec<u8> {
    let key = ml_dsa::ExpandedSigningKey::<P>::from_seed(&(*seed).into());
    key.verifying_key().encode().to_vec()
}

fn dsa_sign<P: ml_dsa::MlDsaParams>(
    seed: &[u8; 32],
    message: &[u8],
    context: &[u8],
    rnd: &[u8; 32],
) -> Vec<u8> {
    let key = ml_dsa::ExpandedSigningKey::<P>::from_seed(&(*seed).into());
    let prefix = [0, context.len() as u8];
    key.sign_internal(&[&prefix, context, message], &(*rnd).into())
        .encode()
        .to_vec()
}

fn dsa_verify<P: ml_dsa::MlDsaParams>(
    public: &[u8],
    message: &[u8],
    context: &[u8],
    signature: &[u8],
) -> bool {
    let (Ok(public), Ok(signature)) = (public.try_into(), signature.try_into()) else {
        return false;
    };
    let key = ml_dsa::VerifyingKey::<P>::decode(public);
    ml_dsa::Signature::<P>::decode(signature)
        .is_some_and(|signature| key.verify_with_context(message, context, &signature))
}

pub fn ml_dsa_public(level: u32, handle: u64) -> Option<Vec<u8>> {
    let seed = seed(handle)?;
    match level {
        44 => Some(dsa_public::<ml_dsa::MlDsa44>(&seed)),
        65 => Some(dsa_public::<ml_dsa::MlDsa65>(&seed)),
        87 => Some(dsa_public::<ml_dsa::MlDsa87>(&seed)),
        _ => None,
    }
}

pub fn ml_dsa_sign(level: u32, handle: u64, message: &[u8], context: &[u8]) -> Option<Vec<u8>> {
    if context.len() > 255 {
        return None;
    }
    let seed = seed(handle)?;
    let rnd = random(32)?;
    let rnd: &[u8; 32] = rnd.as_slice().try_into().ok()?;
    match level {
        44 => Some(dsa_sign::<ml_dsa::MlDsa44>(&seed, message, context, rnd)),
        65 => Some(dsa_sign::<ml_dsa::MlDsa65>(&seed, message, context, rnd)),
        87 => Some(dsa_sign::<ml_dsa::MlDsa87>(&seed, message, context, rnd)),
        _ => None,
    }
}

pub fn ml_dsa_verify(
    level: u32,
    public: &[u8],
    message: &[u8],
    context: &[u8],
    signature: &[u8],
) -> bool {
    context.len() <= 255
        && match level {
            44 => dsa_verify::<ml_dsa::MlDsa44>(public, message, context, signature),
            65 => dsa_verify::<ml_dsa::MlDsa65>(public, message, context, signature),
            87 => dsa_verify::<ml_dsa::MlDsa87>(public, message, context, signature),
            _ => false,
        }
}

pub fn chacha20_poly1305(
    key: &[u8],
    iv: &[u8],
    aad: &[u8],
    data: &[u8],
    encrypt: bool,
) -> Option<Vec<u8>> {
    let cipher = ChaCha20Poly1305::new(&Key::try_from(key).ok()?);
    let nonce = Nonce::try_from(iv).ok()?;
    let payload = Payload { msg: data, aad };
    if encrypt {
        cipher.encrypt(&nonce, payload).ok()
    } else {
        cipher.decrypt(&nonce, payload).ok()
    }
}

enum Aes {
    Aes128(Aes128),
    Aes192(Aes192),
    Aes256(Aes256),
}

impl Aes {
    fn new(key: &[u8]) -> Option<Self> {
        match key.len() {
            16 => Aes128::new_from_slice(key).ok().map(Self::Aes128),
            24 => Aes192::new_from_slice(key).ok().map(Self::Aes192),
            32 => Aes256::new_from_slice(key).ok().map(Self::Aes256),
            _ => None,
        }
    }

    fn encrypt(&self, block: [u8; 16]) -> [u8; 16] {
        let mut block = aes::Block::from(block);
        match self {
            Self::Aes128(cipher) => cipher.encrypt_block(&mut block),
            Self::Aes192(cipher) => cipher.encrypt_block(&mut block),
            Self::Aes256(cipher) => cipher.encrypt_block(&mut block),
        }
        block.into()
    }
}

fn ghash(key: &[u8; 16], parts: &[&[u8]], lengths: [u64; 2]) -> [u8; 16] {
    let mut hash = GHash::new(&(*key).into());
    for part in parts {
        hash.update_padded(part);
    }
    let mut block = [0; 16];
    block[..8].copy_from_slice(&lengths[0].to_be_bytes());
    block[8..].copy_from_slice(&lengths[1].to_be_bytes());
    hash.update(&[block.into()]);
    hash.finalize().into()
}

fn ctr32(cipher: &Aes, counter: &[u8; 16], data: &mut [u8]) {
    let mut block = *counter;
    let start = u32::from_be_bytes([counter[12], counter[13], counter[14], counter[15]]);
    for (index, chunk) in data.chunks_mut(16).enumerate() {
        block[12..].copy_from_slice(&start.wrapping_add(1 + index as u32).to_be_bytes());
        let stream = Zeroizing::new(cipher.encrypt(block));
        for (byte, key) in chunk.iter_mut().zip(stream.iter()) {
            *byte ^= key;
        }
    }
}

pub fn aes_gcm(key: &[u8], iv: &[u8], aad: &[u8], data: &[u8], encrypt: bool) -> Option<Vec<u8>> {
    let cipher = Aes::new(key)?;
    if iv.is_empty() || (!encrypt && data.len() < 16) {
        return None;
    }
    let hash_key = Zeroizing::new(cipher.encrypt([0; 16]));
    let counter = if iv.len() == 12 {
        let mut block = [0; 16];
        block[..12].copy_from_slice(iv);
        block[15] = 1;
        block
    } else {
        ghash(&hash_key, &[iv], [0, iv.len() as u64 * 8])
    };
    let mask = cipher.encrypt(counter);
    let tag_of = |text: &[u8]| {
        let mut tag = ghash(
            &hash_key,
            &[aad, text],
            [aad.len() as u64 * 8, text.len() as u64 * 8],
        );
        for (byte, key) in tag.iter_mut().zip(mask) {
            *byte ^= key;
        }
        tag
    };
    if encrypt {
        let mut out = data.to_vec();
        ctr32(&cipher, &counter, &mut out);
        let tag = tag_of(&out);
        out.extend_from_slice(&tag);
        return Some(out);
    }
    let (text, tag) = data.split_at(data.len() - 16);
    let difference = tag_of(text)
        .iter()
        .zip(tag)
        .fold(0, |sum, (left, right)| sum | (left ^ right));
    if difference != 0 {
        return None;
    }
    let mut out = text.to_vec();
    ctr32(&cipher, &counter, &mut out);
    Some(out)
}

unsafe fn slice<'a>(pointer: *const u8, length: usize) -> &'a [u8] {
    if length == 0 || pointer.is_null() {
        &[]
    } else {
        unsafe { std::slice::from_raw_parts(pointer, length) }
    }
}

unsafe fn write(out: *mut u8, capacity: usize, bytes: &[u8]) -> usize {
    if !out.is_null() && capacity >= bytes.len() {
        unsafe { std::ptr::copy_nonoverlapping(bytes.as_ptr(), out, bytes.len()) };
    }
    bytes.len()
}

/// # Safety
/// `bytes` must point to `length` readable bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_crypto_key_new(
    bytes: *const u8,
    length: usize,
    extractable: bool,
) -> u64 {
    insert(
        Zeroizing::new(unsafe { slice(bytes, length) }.to_vec()),
        extractable,
    )
}

#[unsafe(no_mangle)]
pub extern "C" fn sn_crypto_key_random(length: usize, extractable: bool) -> u64 {
    random(length).map_or(0, |bytes| insert(bytes, extractable))
}

#[unsafe(no_mangle)]
pub extern "C" fn sn_crypto_key_retain(handle: u64) {
    retain(handle);
}

#[unsafe(no_mangle)]
pub extern "C" fn sn_crypto_key_release(handle: u64) {
    release(handle);
}

#[unsafe(no_mangle)]
pub extern "C" fn sn_crypto_key_extractable(handle: u64) -> bool {
    is_extractable(handle).unwrap_or(false)
}

/// # Safety
/// `out` must point to `capacity` writable bytes or be null.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_crypto_key_read(handle: u64, out: *mut u8, capacity: usize) -> usize {
    read(handle).map_or(usize::MAX, |bytes| unsafe { write(out, capacity, &bytes) })
}

/// # Safety
/// `key` must point to 32 readable bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_crypto_set_seal_key(key: *const u8) {
    if let Ok(key) = unsafe { slice(key, 32) }.try_into() {
        set_seal_key(key);
    }
}

/// # Safety
/// `out` must point to `capacity` writable bytes or be null.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_crypto_seal(handle: u64, out: *mut u8, capacity: usize) -> usize {
    seal(handle).map_or(usize::MAX, |sealed| unsafe {
        write(out, capacity, &sealed)
    })
}

/// # Safety
/// `sealed` must point to `length` readable bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_crypto_unseal(sealed: *const u8, length: usize) -> u64 {
    unseal(unsafe { slice(sealed, length) }).unwrap_or(0)
}

/// # Safety
/// `out` must point to 32 writable bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_ed25519_public(handle: u64, out: *mut u8) -> bool {
    ed25519_public(handle).is_some_and(|public| unsafe { write(out, 32, &public) } == 32)
}

/// # Safety
/// `message` must point to `length` readable bytes and `out` to 64 writable bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_ed25519_sign(
    handle: u64,
    message: *const u8,
    length: usize,
    out: *mut u8,
) -> bool {
    ed25519_sign(handle, unsafe { slice(message, length) })
        .is_some_and(|signature| unsafe { write(out, 64, &signature) } == 64)
}

/// # Safety
/// `public` must point to 32 readable bytes, `message` to `length`, and `signature` to 64.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_ed25519_verify(
    public: *const u8,
    message: *const u8,
    length: usize,
    signature: *const u8,
) -> bool {
    let (Ok(public), Ok(signature)) = (
        <[u8; 32]>::try_from(unsafe { slice(public, 32) }),
        <[u8; 64]>::try_from(unsafe { slice(signature, 64) }),
    ) else {
        return false;
    };
    ed25519_verify(&public, unsafe { slice(message, length) }, &signature)
}

/// # Safety
/// `out` must point to 32 writable bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_x25519_public(handle: u64, out: *mut u8) -> bool {
    x25519_public(handle).is_some_and(|public| unsafe { write(out, 32, &public) } == 32)
}

/// # Safety
/// `peer` must point to 32 readable bytes and `out` to 32 writable bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_x25519_derive(handle: u64, peer: *const u8, out: *mut u8) -> bool {
    let Ok(peer) = <[u8; 32]>::try_from(unsafe { slice(peer, 32) }) else {
        return false;
    };
    x25519_derive(handle, &peer)
        .is_some_and(|shared| unsafe { write(out, 32, shared.as_ref()) } == 32)
}

/// # Safety
/// Each pointer must point to its length in readable bytes, and `out` to `capacity` writable bytes.
#[unsafe(no_mangle)]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn sn_aes_gcm(
    key: *const u8,
    key_length: usize,
    iv: *const u8,
    iv_length: usize,
    aad: *const u8,
    aad_length: usize,
    data: *const u8,
    data_length: usize,
    encrypt: bool,
    out: *mut u8,
    capacity: usize,
) -> usize {
    let result = aes_gcm(
        unsafe { slice(key, key_length) },
        unsafe { slice(iv, iv_length) },
        unsafe { slice(aad, aad_length) },
        unsafe { slice(data, data_length) },
        encrypt,
    );
    reply(result, out, capacity)
}

fn reply(result: Option<Vec<u8>>, out: *mut u8, capacity: usize) -> usize {
    match result.map(Zeroizing::new) {
        Some(bytes) if bytes.len() <= capacity => unsafe { write(out, capacity, &bytes) },
        _ => usize::MAX,
    }
}

/// # Safety
/// `out` must point to `capacity` writable bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_ml_kem_public(
    level: u32,
    handle: u64,
    out: *mut u8,
    capacity: usize,
) -> usize {
    reply(ml_kem_public(level, handle), out, capacity)
}

/// # Safety
/// `public` must point to `length` readable bytes, `out` to `capacity` writable bytes, and `shared` to 32.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_ml_kem_encapsulate(
    level: u32,
    public: *const u8,
    length: usize,
    out: *mut u8,
    capacity: usize,
    shared: *mut u8,
) -> usize {
    let Some((ciphertext, secret)) = ml_kem_encapsulate(level, unsafe { slice(public, length) })
    else {
        return usize::MAX;
    };
    if ciphertext.len() > capacity {
        return usize::MAX;
    }
    unsafe { write(shared, 32, secret.as_ref()) };
    unsafe { write(out, capacity, &ciphertext) }
}

/// # Safety
/// `ciphertext` must point to `length` readable bytes and `shared` to 32 writable bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_ml_kem_decapsulate(
    level: u32,
    handle: u64,
    ciphertext: *const u8,
    length: usize,
    shared: *mut u8,
) -> bool {
    ml_kem_decapsulate(level, handle, unsafe { slice(ciphertext, length) })
        .is_some_and(|secret| unsafe { write(shared, 32, secret.as_ref()) } == 32)
}

/// # Safety
/// `out` must point to `capacity` writable bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_ml_dsa_public(
    level: u32,
    handle: u64,
    out: *mut u8,
    capacity: usize,
) -> usize {
    reply(ml_dsa_public(level, handle), out, capacity)
}

/// # Safety
/// Each pointer must point to its length in readable bytes, and `out` to `capacity` writable bytes.
#[unsafe(no_mangle)]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn sn_ml_dsa_sign(
    level: u32,
    handle: u64,
    message: *const u8,
    message_length: usize,
    context: *const u8,
    context_length: usize,
    out: *mut u8,
    capacity: usize,
) -> usize {
    let message = unsafe { slice(message, message_length) };
    let context = unsafe { slice(context, context_length) };
    reply(ml_dsa_sign(level, handle, message, context), out, capacity)
}

/// # Safety
/// Each pointer must point to its length in readable bytes.
#[unsafe(no_mangle)]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn sn_ml_dsa_verify(
    level: u32,
    public: *const u8,
    public_length: usize,
    message: *const u8,
    message_length: usize,
    context: *const u8,
    context_length: usize,
    signature: *const u8,
    signature_length: usize,
) -> bool {
    ml_dsa_verify(
        level,
        unsafe { slice(public, public_length) },
        unsafe { slice(message, message_length) },
        unsafe { slice(context, context_length) },
        unsafe { slice(signature, signature_length) },
    )
}

/// # Safety
/// Each pointer must point to its length in readable bytes, and `out` to `capacity` writable bytes.
#[unsafe(no_mangle)]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn sn_chacha20_poly1305(
    key: *const u8,
    key_length: usize,
    iv: *const u8,
    iv_length: usize,
    aad: *const u8,
    aad_length: usize,
    data: *const u8,
    data_length: usize,
    encrypt: bool,
    out: *mut u8,
    capacity: usize,
) -> usize {
    let result = chacha20_poly1305(
        unsafe { slice(key, key_length) },
        unsafe { slice(iv, iv_length) },
        unsafe { slice(aad, aad_length) },
        unsafe { slice(data, data_length) },
        encrypt,
    );
    reply(result, out, capacity)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn signs_and_verifies_rfc_8032_test_one() {
        let seed = hex("9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60");
        let handle = insert(Zeroizing::new(seed), false);
        let public = ed25519_public(handle).expect("public");
        assert_eq!(
            public.to_vec(),
            hex("d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a")
        );
        let signature = ed25519_sign(handle, b"").expect("signature");
        assert!(ed25519_verify(&public, b"", &signature));
        assert!(!ed25519_verify(&public, b"x", &signature));
        release(handle);
        assert!(read(handle).is_none());
    }

    #[test]
    fn derives_rfc_7748_shared_secret() {
        let alice = insert(
            Zeroizing::new(hex(
                "77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a",
            )),
            false,
        );
        let bob: [u8; 32] = hex("de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f")
            .try_into()
            .expect("peer");
        let shared = x25519_derive(alice, &bob).expect("shared");
        assert_eq!(
            shared.to_vec(),
            hex("4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742")
        );
        assert!(x25519_derive(alice, &[0; 32]).is_none());
    }

    #[test]
    fn seals_and_unseals_with_the_extractable_flag() {
        let handle = insert(Zeroizing::new(vec![1, 2, 3]), false);
        let sealed = seal(handle).expect("sealed");
        let copy = unseal(&sealed).expect("copy");
        assert_eq!(read(copy).expect("bytes").to_vec(), vec![1, 2, 3]);
        assert_eq!(is_extractable(copy), Some(false));
        let mut tampered = sealed;
        let last = tampered.len() - 1;
        tampered[last] ^= 1;
        assert!(unseal(&tampered).is_none());
    }

    #[test]
    fn aes_gcm_takes_any_iv_length() {
        let sealed = aes_gcm(&[0; 16], &[0; 12], &[], &[0; 16], true).expect("sealed");
        assert_eq!(
            sealed,
            hex("0388dace60b6a392f328c2b971b2fe78ab6e47d42cec13bdf53a67b21257bddf")
        );
        let key = hex("feffe9928665731c6d6a8f9467308308");
        let iv = hex("cafebabefacedbad");
        let aad = hex("feedfacedeadbeeffeedfacedeadbeefabaddad2");
        let plain = hex(
            "d9313225f88406e5a55909c5aff5269a86a7a9531534f7da2e4c303d8a318a721c3c0c95956809532fcf0e2449a6b525b16aedf5aa0de657ba637b39",
        );
        let sealed = aes_gcm(&key, &iv, &aad, &plain, true).expect("sealed");
        assert_eq!(
            sealed,
            hex(
                "61353b4c2806934a777ff51fa22a4755699b2a714fcdc6f83766e5f97b6c742373806900e49f24b22b097544d4896b424989b5e1ebac0f07c23f45983612d2e79e3b0785561be14aaca2fccb"
            )
        );
        assert_eq!(
            aes_gcm(&key, &iv, &aad, &sealed, false).expect("opened"),
            plain
        );
        let sealed = aes_gcm(&[7; 32], &[9], &[], b"hello world", true).expect("sealed");
        assert_eq!(
            sealed,
            hex("25e36ef70da9a179b96f8a4f09588da610c355f49b8ee93e4df7b5")
        );
        let mut tampered = sealed;
        tampered[0] ^= 1;
        assert!(aes_gcm(&[7; 32], &[9], &[], &tampered, false).is_none());
    }

    #[test]
    fn ml_kem_round_trips_for_both_levels() {
        for level in [768, 1024] {
            let handle = insert(random(64).expect("seed"), false);
            let public = ml_kem_public(level, handle).expect("public");
            let (ciphertext, shared) = ml_kem_encapsulate(level, &public).expect("encapsulate");
            let opened = ml_kem_decapsulate(level, handle, &ciphertext).expect("decapsulate");
            assert_eq!(*shared, *opened);
            assert!(ml_kem_encapsulate(level, &public[1..]).is_none());
        }
    }

    #[test]
    fn ml_dsa_signs_with_a_context() {
        for level in [44, 65, 87] {
            let handle = insert(random(32).expect("seed"), false);
            let public = ml_dsa_public(level, handle).expect("public");
            let signature = ml_dsa_sign(level, handle, b"message", b"context").expect("sign");
            assert!(ml_dsa_verify(
                level, &public, b"message", b"context", &signature
            ));
            assert!(!ml_dsa_verify(
                level, &public, b"message", b"other", &signature
            ));
            assert!(ml_dsa_sign(level, handle, b"message", &[0; 256]).is_none());
        }
    }

    #[test]
    fn chacha20_poly1305_matches_rfc_8439() {
        let plain = b"Ladies and Gentlemen of the class of '99: If I could offer you only one tip for the future, sunscreen would be it.";
        let key: Vec<u8> = (0x80..=0x9f).collect();
        let iv = hex("070000004041424344454647");
        let aad = hex("50515253c0c1c2c3c4c5c6c7");
        let sealed = chacha20_poly1305(&key, &iv, &aad, plain, true).expect("seal");
        assert_eq!(
            sealed[plain.len()..],
            hex("1ae10b594f09e26a7e902ecbd0600691")
        );
        let opened = chacha20_poly1305(&key, &iv, &aad, &sealed, false).expect("open");
        assert_eq!(opened, plain);
        assert!(chacha20_poly1305(&key, &iv, &[], &sealed, false).is_none());
    }

    fn hex(text: &str) -> Vec<u8> {
        (0..text.len())
            .step_by(2)
            .map(|index| u8::from_str_radix(&text[index..index + 2], 16).expect("hex"))
            .collect()
    }
}
