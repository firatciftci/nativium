import type { NextApiRequest, NextApiResponse } from "next";

export default function handler(
  request: NextApiRequest,
  response: NextApiResponse,
) {
  response.json({
    greeting: `Hello from the server, ${String(request.query["name"])}`,
  });
}
