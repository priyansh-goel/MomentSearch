import { reviewerGuide } from "@/lib/demo-guide";
import { demoOrigins } from "@/lib/demo-origin";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return Response.json(reviewerGuide(demoOrigins(request.headers)), {
    headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" },
  });
}
