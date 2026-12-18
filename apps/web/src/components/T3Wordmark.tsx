import type { SVGProps } from "react";

export function T3Wordmark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} viewBox="0 0 31 20" xmlns="http://www.w3.org/2000/svg">
      <path
        d="M2 17V3l6 8 6-8v14M20 5c1-3 9-3 9 2 0 2-2 3-4 3 2 0 4 1 4 3 0 5-8 5-9 2"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
