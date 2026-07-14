import type { SVGProps } from "react";

export default function ZipperPullIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      {...props}
    >
      <defs>
        <filter id="z-neon" x="-80%" y="-80%" width="260%" height="260%">
          <feGaussianBlur in="SourceGraphic" stdDeviation="2.5" result="glow1"/>
          <feGaussianBlur in="SourceGraphic" stdDeviation="1" result="glow2"/>
          <feMerge>
            <feMergeNode in="glow1"/>
            <feMergeNode in="glow2"/>
            <feMergeNode in="SourceGraphic"/>
          </feMerge>
        </filter>
      </defs>

      <g filter="url(#z-neon)">
        {/* Top horizontal bar */}
        <line x1="5" y1="5" x2="19" y2="5" stroke="currentColor" strokeWidth="3.2" strokeLinecap="butt"/>
        {/* Diagonal */}
        <line x1="19" y1="5" x2="5" y2="19" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round"/>
        {/* Bottom horizontal bar */}
        <line x1="5" y1="19" x2="19" y2="19" stroke="currentColor" strokeWidth="3.2" strokeLinecap="butt"/>

        {/* Serifs — top-left */}
        <line x1="5" y1="2.5" x2="5" y2="7.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
        {/* Serifs — top-right */}
        <line x1="19" y1="2.5" x2="19" y2="7.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
        {/* Serifs — bottom-left */}
        <line x1="5" y1="16.5" x2="5" y2="21.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
        {/* Serifs — bottom-right */}
        <line x1="19" y1="16.5" x2="19" y2="21.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
      </g>
    </svg>
  );
}
