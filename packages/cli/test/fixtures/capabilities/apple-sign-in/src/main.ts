import { appleSignIn } from "@nativium/core/native";

document.body.addEventListener("click", () => {
  void appleSignIn.signIn({ scope: "email" });
});
