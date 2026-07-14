import type { SVGProps } from "react";

export default function ZipperPullIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      {...props}
    >
      <circle
        cx="12"
        cy="6.5"
        r="3.5"
        stroke="currentColor"
        strokeWidth="2.2"
        fill="none"
        strokeLinecap="round"
      />
      <rect
        x="7.5"
        y="9"
        width="9"
        height="13.5"
        rx="2.5"
        fill="currentColor"
      />
    </svg>
  );
}
