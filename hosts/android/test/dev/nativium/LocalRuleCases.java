package dev.nativium;

import java.net.InetAddress;
import java.util.ArrayList;
import java.util.List;

final class LocalRuleCases {
  public static void main(String[] cases) throws Exception {
    for (String text : cases) {
      String[] parts = text.split(" ");
      List<LocalRule.Subnet> own = new ArrayList<>();
      for (String subnet : parts[1].split(",")) {
        String[] pair = subnet.split("/");
        own.add(new LocalRule.Subnet(InetAddress.getByName(pair[0]).getAddress(), Integer.parseInt(pair[1])));
      }
      InetAddress address = InetAddress.getByName(parts[0]);
      boolean isBlocked = LocalRule.blocks(address, own, parts.length > 2);
      System.out.println((isBlocked ? "blocked" : "open") + " " + (LocalRule.isNearby(address, own) ? "nearby" : "far"));
    }
  }
}
