import type { SVGProps } from "react";

export default function ZipperPullIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      {...props}
    >
      {/* Left open zipper arm */}
      <path
        d="M 10 9 L 3.5 1.5"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      {/* Left zipper teeth (small inward ticks) */}
      <line x1="8.2" y1="7.4" x2="9.8" y2="5.9" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round"/>
      <line x1="5.8" y1="4.8" x2="7.4" y2="3.3" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round"/>

      {/* Right open zipper arm */}
      <path
        d="M 14 9 L 20.5 1.5"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      {/* Right zipper teeth (small inward ticks) */}
      <line x1="15.8" y1="7.4" x2="14.2" y2="5.9" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round"/>
      <line x1="18.2" y1="4.8" x2="16.6" y2="3.3" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round"/>

      {/* Pull ring (собачка) */}
      <circle
        cx="12"
        cy="10.5"
        r="3"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      {/* Pull body (собачка) */}
      <rect
        x="9.5"
        y="12.5"
        width="5"
        height="6"
        rx="1.8"
        fill="currentColor"
      />
      {/* Closed zipper track below */}
      <line
        x1="12"
        y1="18.5"
        x2="12"
        y2="23"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}
