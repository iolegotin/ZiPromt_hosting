import type { SVGProps } from "react";

export default function ZipperPullIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      {...props}
    >
      {/* Left open zipper arm — reaches top-left corner of viewBox */}
      <path
        d="M 8.5 6.5 L 0 0"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      {/* Right open zipper arm — reaches top-right corner */}
      <path
        d="M 15.5 6.5 L 24 0"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      {/* Pull ring (собачка) — dominant */}
      <circle
        cx="12"
        cy="9"
        r="5"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
      />
      {/* Pull body (собачка) — dominant */}
      <rect
        x="7.5"
        y="12.8"
        width="9"
        height="10"
        rx="2.5"
        fill="currentColor"
      />
      {/* Closed zipper track — exits bottom edge */}
      <line
        x1="12"
        y1="22.8"
        x2="12"
        y2="24"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
    </svg>
  );
}
