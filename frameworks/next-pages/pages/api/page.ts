import type { NextApiRequest, NextApiResponse } from "next";

export default function handler(_: NextApiRequest, response: NextApiResponse) {
  response.setHeader("Content-Type", "text/html");
  response.send('<h1>Sign in</h1><p class="message">From an API route</p>');
}
