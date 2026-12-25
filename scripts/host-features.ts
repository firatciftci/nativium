const HOST_FEATURES: Record<string, string> = {
  "nativium-audio": "nativium-audio/device",
};

export function hostFeatures(crates: Array<string>): Array<string> {
  const features = crates.flatMap((crate) => HOST_FEATURES[crate] ?? []);
  return features.map((feature) => `--features=${feature}`);
}
