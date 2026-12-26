import { Head, Html, Main, NextScript } from "next/document";

export default function Document() {
  return (
    <Html data-document="own">
      <Head>
        <meta name="theme-color" content="#ffffff" />
      </Head>
      <body className="light">
        <script
          dangerouslySetInnerHTML={{
            __html: 'document.body.dataset.theme = "light";',
          }}
        />
        <Main />
        <div id="overlays" />
        <NextScript />
      </body>
    </Html>
  );
}
