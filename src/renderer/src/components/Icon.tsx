import type { SVGProps } from 'react'

// One optical grid, stroke weight and corner treatment for every product icon.
const paths = {
  home: 'M4 10 12 4l8 6v10h-5v-6H9v6H4Z',
  mail: 'M4 6h16v12H4ZM4 7l8 6 8-6',
  status: 'M4 5h4v14H4ZM10 5h4v9h-4ZM16 5h4v12h-4Z',
  profile: 'M8 8a4 4 0 1 0 8 0 4 4 0 0 0-8 0ZM4 20a8 8 0 0 1 16 0',
  settings: 'M4 7h9m4 0h3M4 17h3m4 0h9M13 4v6M7 14v6',
  close: 'm6 6 12 12M6 18 18 6',
  chevronDown: 'm6 9 6 6 6-6',
  external: 'M14 4h6v6m0-6L10 14M10 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-5',
  arrowRight: 'M4 12h16m-6-6 6 6-6 6',
  check: 'm5 12 4 4L19 6',
  plus: 'M12 5v14M5 12h14',
  search: 'M16 10a6 6 0 1 0-12 0 6 6 0 0 0 12 0Zm-2 4 6 6',
  sync: 'M20 10a8 8 0 0 0-14-4L4 8m0-5v5h5M4 14a8 8 0 0 0 14 4l2-2m0 5v-5h-5',
  upload: 'M12 16V4m-5 5 5-5 5 5M4 16v4h16v-4',
  send: 'm3 4 18 8-18 8 4-8-4-8Zm4 8h14',
  edit: 'm14 5 5 5M4 20l5-1L20 8l-5-5L4 14Z',
  archive: 'M4 4h16v5H4Zm1 5v11h14V9M9 13h6',
  attachment: 'm9 13 6-6a3 3 0 0 1 4 4l-8 8a5 5 0 0 1-7-7l8-8'
} as const

export type IconName = keyof typeof paths

type IconProps = SVGProps<SVGSVGElement> & { name: IconName; size?: number }
export function Icon({ name, size = 20, className = '', ...props }: IconProps): React.JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={`om-icon ${className}`}
      {...props}
    >
      <path d={paths[name]} />
    </svg>
  )
}
