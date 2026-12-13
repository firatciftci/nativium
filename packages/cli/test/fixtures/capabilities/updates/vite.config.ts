import { nativium } from "@nativium/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [
    nativium({
      app: {
        origin: "https://app.example.com",
        updates: {
          url: "http://localhost:8765/",
          publicKey:
            "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEGw7bIwmZqJPQj9+BC0jLgW9+55kZVraWcb0XSETc46LPFYoRxrhELCk0k5vsOT8rfMNski7M2L5X+32FlkyULQ==",
        },
      },
    }),
  ],
});
