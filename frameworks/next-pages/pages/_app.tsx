import type { AppProps } from "next/app";
import "../styles.css";

export default function App({ Component, pageProps }: AppProps) {
  return (
    <div className="app">
      <Component {...pageProps} />
    </div>
  );
}
