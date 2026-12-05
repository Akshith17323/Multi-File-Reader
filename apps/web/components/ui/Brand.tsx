import Link from "next/link";
import { Library } from "lucide-react";

export default function Brand({ href = "/" }: { href?: string }) {
  return (
    <Link href={href} className="inline-flex shrink-0 items-center gap-2.5 rounded-lg">
      <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-on-primary">
        <Library size={16} strokeWidth={1.5} aria-hidden="true" />
      </span>
      <span className="text-base font-semibold tracking-tight text-foreground">MultiReader</span>
    </Link>
  );
}
