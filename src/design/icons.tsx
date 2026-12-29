import type { SVGProps } from 'react';

type P = SVGProps<SVGSVGElement> & { size?: number };

function Svg({ size = 16, children, ...rest }: P) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...rest}>
      {children}
    </svg>
  );
}

export const Icon = {
  Horizon: (p: P) => (
    <Svg {...p}>
      <path d="M1.5 11.5 5 7l3 2.5L14.5 3" />
      <path d="M1.5 14h13" opacity={0.5} />
    </Svg>
  ),
  Causal: (p: P) => (
    <Svg {...p}>
      <rect x="1.5" y="2" width="4" height="3.5" rx="1" />
      <rect x="10.5" y="5.5" width="4" height="3.5" rx="1" />
      <rect x="1.5" y="10.5" width="4" height="3.5" rx="1" />
      <path d="M5.5 3.75c3 0 2 3.5 5 3.5M5.5 12.25c3 0 2-5 5-5" />
    </Svg>
  ),
  Multiverse: (p: P) => (
    <Svg {...p}>
      <circle cx="4" cy="3.5" r="1.6" />
      <circle cx="4" cy="12.5" r="1.6" />
      <circle cx="12" cy="6" r="1.6" />
      <path d="M4 5.1v5.8M4 8c0-2 2-2 6.5-2" />
    </Svg>
  ),
  Pulse: (p: P) => (
    <Svg {...p}>
      <path d="M1.5 8.5h3l1.5-4 3 8 1.5-4h4" />
    </Svg>
  ),
  Stress: (p: P) => (
    <Svg {...p}>
      <path d="M8 1.5 14.5 13.5h-13z" />
      <path d="M8 6v3.5M8 11.6v.1" />
    </Svg>
  ),
  Command: (p: P) => (
    <Svg {...p}>
      <path d="M5 5h6v6H5z M5 5a2 2 0 1 1-2-2 2 2 0 0 1 2 2Zm6 0a2 2 0 1 0 2-2 2 2 0 0 0-2 2Zm0 6a2 2 0 1 1 2 2 2 2 0 0 1-2-2Zm-6 0a2 2 0 1 0-2 2 2 2 0 0 0 2-2Z" />
    </Svg>
  ),
  Sun: (p: P) => (
    <Svg {...p}>
      <circle cx="8" cy="8" r="3" />
      <path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1 1M11.6 11.6l1 1M3.4 12.6l1-1M11.6 4.4l1-1" />
    </Svg>
  ),
  Moon: (p: P) => (
    <Svg {...p}>
      <path d="M13.5 9.5A5.5 5.5 0 0 1 6.5 2.5a5.5 5.5 0 1 0 7 7Z" />
    </Svg>
  ),
  Sound: (p: P) => (
    <Svg {...p}>
      <path d="M2 6h2.5L8 3v10L4.5 10H2z" />
      <path d="M10.5 5.5a3.5 3.5 0 0 1 0 5M12.5 3.5a6.3 6.3 0 0 1 0 9" />
    </Svg>
  ),
  Mute: (p: P) => (
    <Svg {...p}>
      <path d="M2 6h2.5L8 3v10L4.5 10H2z" />
      <path d="m10.5 6 4 4m0-4-4 4" />
    </Svg>
  ),
  Fork: (p: P) => (
    <Svg {...p}>
      <circle cx="4" cy="3" r="1.5" />
      <circle cx="12" cy="3" r="1.5" />
      <circle cx="8" cy="13" r="1.5" />
      <path d="M4 4.5v1c0 2 4 2 4 4v2M12 4.5v1c0 2-4 2-4 4" />
    </Svg>
  ),
  Plus: (p: P) => (
    <Svg {...p}>
      <path d="M8 3v10M3 8h10" />
    </Svg>
  ),
  Close: (p: P) => (
    <Svg {...p}>
      <path d="m4 4 8 8m0-8-8 8" />
    </Svg>
  ),
  Undo: (p: P) => (
    <Svg {...p}>
      <path d="M5 4 2 7l3 3" />
      <path d="M2 7h7.5a4 4 0 0 1 0 8H7" />
    </Svg>
  ),
  Redo: (p: P) => (
    <Svg {...p}>
      <path d="m11 4 3 3-3 3" />
      <path d="M14 7H6.5a4 4 0 0 0 0 8H9" />
    </Svg>
  ),
  Download: (p: P) => (
    <Svg {...p}>
      <path d="M8 2v8M4.5 6.5 8 10l3.5-3.5M2.5 13.5h11" />
    </Svg>
  ),
  Upload: (p: P) => (
    <Svg {...p}>
      <path d="M8 10V2M4.5 5.5 8 2l3.5 3.5M2.5 13.5h11" />
    </Svg>
  ),
  Report: (p: P) => (
    <Svg {...p}>
      <path d="M3.5 1.5h6l3 3v10h-9z" />
      <path d="M9.5 1.5v3h3M5.5 8h5M5.5 10.5h5M5.5 13h3" />
    </Svg>
  ),
  Bolt: (p: P) => (
    <Svg {...p}>
      <path d="M9 1.5 3.5 9h4L7 14.5 12.5 7h-4z" />
    </Svg>
  ),
  Trash: (p: P) => (
    <Svg {...p}>
      <path d="M2.5 4h11M6 4V2.5h4V4M4 4l.7 9.5h6.6L12 4" />
    </Svg>
  ),
  Anchor: (p: P) => (
    <Svg {...p}>
      <circle cx="8" cy="3.5" r="1.6" />
      <path d="M8 5.1v9M5 7.5h6M2.5 9.5a5.5 5.5 0 0 0 11 0" />
    </Svg>
  ),
  Chevron: (p: P) => (
    <Svg {...p}>
      <path d="m4.5 6.5 3.5 3.5 3.5-3.5" />
    </Svg>
  ),
  Check: (p: P) => (
    <Svg {...p}>
      <path d="m3 8.5 3 3 7-7" />
    </Svg>
  ),
  Target: (p: P) => (
    <Svg {...p}>
      <circle cx="8" cy="8" r="6" />
      <circle cx="8" cy="8" r="2.5" />
    </Svg>
  ),
  Layers: (p: P) => (
    <Svg {...p}>
      <path d="M8 2 14.5 5.5 8 9 1.5 5.5z" />
      <path d="m1.5 8.5 6.5 3.5 6.5-3.5M1.5 11.5 8 15l6.5-3.5" opacity={0.6} />
    </Svg>
  ),
};
