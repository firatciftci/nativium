package dev.nativium;

import java.net.Inet4Address;
import java.net.InetAddress;
import java.util.Arrays;
import java.util.List;

final class LocalRule {
  static final class Subnet {
    private final byte[] address;
    private final int length;

    Subnet(byte[] address, int length) {
      this.address = address;
      this.length = length;
    }

    boolean contains(InetAddress other) {
      return contains(other.getAddress());
    }

    boolean contains(byte[] other) {
      if (other.length != address.length) return false;
      for (int bit = 0; bit < length; bit++) {
        int mask = 0x80 >> (bit % 8);
        if ((address[bit / 8] & mask) != (other[bit / 8] & mask)) return false;
      }
      return true;
    }
  }

  private static final List<Subnet> PRIVATE_V4 =
      List.of(v4(10, 0, 8), v4(100, 64, 10), v4(169, 254, 16), v4(172, 16, 12), v4(192, 168, 16));

  private LocalRule() {}

  private static Subnet v4(int first, int second, int length) {
    return new Subnet(new byte[] {(byte) first, (byte) second, 0, 0}, length);
  }

  static boolean blocks(InetAddress address, List<Subnet> own, boolean hasProxy) {
    return !hasProxy && !address.isLoopbackAddress() && !isOurs(address, own) && isBesideUs(address, own);
  }

  static boolean isNearby(InetAddress address, List<Subnet> own) {
    return address.isLoopbackAddress() || isPrivate(address) || isBesideUs(address, own);
  }

  private static boolean isOurs(InetAddress address, List<Subnet> own) {
    return own.stream().anyMatch(subnet -> Arrays.equals(subnet.address, address.getAddress()));
  }

  private static boolean isBesideUs(InetAddress address, List<Subnet> own) {
    return own.stream().anyMatch(subnet -> subnet.contains(address) && isLocalSubnet(subnet));
  }

  private static boolean isLocalSubnet(Subnet subnet) {
    if (subnet.address.length != 4) return subnet.length > 0;
    return PRIVATE_V4.stream()
        .anyMatch(range -> subnet.length >= range.length && range.contains(subnet.address));
  }

  private static boolean isPrivate(InetAddress address) {
    if (address instanceof Inet4Address) return PRIVATE_V4.stream().anyMatch(range -> range.contains(address));
    return address.isLinkLocalAddress() || (address.getAddress()[0] & 0xfe) == 0xfc;
  }
}
