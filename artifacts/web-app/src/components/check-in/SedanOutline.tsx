/* Original sedan technical line art. Each view stays inside its legacy region so saved marks keep their meaning. */
const INK = "#1f2329";
const GLASS = "#f1f5f8";

function SedanSide() {
  return <g fill="none" stroke={INK} strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round">
    <path d="M8 102Q8 87 22 83L94 71Q113 67 130 56L170 33Q182 26 200 26H262Q281 27 297 41L323 63L366 69Q380 72 382 85L384 105Q384 118 371 120H341A30 30 0 0 0 281 120H107A30 30 0 0 0 47 120H19Q8 118 8 108Z" fill="#fff" strokeWidth="2"/>
    <path d="M138 62L173 39Q183 32 197 32H222V62Z M230 32H260Q276 33 289 45L305 62H230Z" fill={GLASS}/>
    <path d="M226 30V116 M130 64Q126 90 132 116 M310 64Q316 90 304 116 M96 72L322 66 M60 104H300"/>
    <path d="M140 60l-8 2-1 7 9-1" fill="#fff"/>
    <path d="M170 76h14m80 0h14" strokeWidth="2.2"/>
    <path d="M12 85L42 80L44 89L14 93Z M366 73L380 76L382 89L368 87Z" fill="#fff" strokeWidth="1.3"/>
    <path d="M10 106H34M370 106H384" strokeWidth="1.2"/>
    <path d="M43 120A34 34 0 0 1 111 120M277 120A34 34 0 0 1 345 120"/>
    {[77, 311].map(cx => <g key={cx}>
      <circle cx={cx} cy="120" r="25" fill="#fff" strokeWidth="2"/>
      <circle cx={cx} cy="120" r="15"/>
      <circle cx={cx} cy="120" r="4"/>
    </g>)}
  </g>;
}

function SedanEnd({ rear }: { rear?: boolean }) {
  return <g fill="none" stroke={INK} strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round">
    <path d="M18 128V140H36V128M94 128V140H112V128" fill="#fff"/>
    <path d="M4 64Q6 54 18 50L30 18Q34 8 48 7H82Q96 8 100 18L112 50Q124 54 126 64L127 112Q126 126 114 128H16Q4 126 3 112Z" fill="#fff" strokeWidth="2"/>
    <path d="M34 22Q37 14 48 13H82Q93 14 96 22L104 46H26Z" fill={GLASS}/>
    <path d="M18 51l-14-4v8l12 2M112 51l14-4v8l-12 2"/>
    <path d="M6 66Q40 58 65 58Q90 58 124 66"/>
    {rear ? <>
      <path d="M9 72L36 74L34 86L10 84Z M121 72L94 74L96 86L120 84Z" fill="#fff"/>
      <rect x="47" y="80" width="36" height="14" rx="2"/>
      <path d="M8 102H122M100 116h10"/>
    </> : <>
      <path d="M9 72Q22 70 36 76L32 84L10 82Z M121 72Q108 70 94 76L98 84L120 82Z" fill="#fff"/>
      <path d="M42 80H88L84 94H46Z M46 86H84"/>
      <rect x="49" y="100" width="32" height="9" rx="1"/>
      <path d="M8 104Q65 112 122 104"/>
    </>}
  </g>;
}

function SedanTop() {
  return <g fill="none" stroke={INK} strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round">
    <path d="M30 14Q40 3 60 2H102Q122 3 132 14Q146 34 148 70V170Q146 205 132 220Q122 230 102 231H60Q40 230 30 220Q16 205 14 170V70Q16 34 30 14Z" fill="#fff" strokeWidth="2"/>
    <path d="M36 24Q50 14 81 14Q112 14 126 24 M30 36L42 70 M132 36L120 70"/>
    <path d="M42 70Q81 56 120 70L126 96Q81 88 36 96Z" fill={GLASS}/>
    <path d="M36 96Q81 88 126 96V150Q81 156 36 150Z"/>
    <path d="M36 150Q81 156 126 150L120 176Q81 186 42 176Z" fill={GLASS}/>
    <path d="M42 176L32 208 M120 176L130 208 M38 216Q81 224 124 216"/>
    <path d="M24 70V170M138 70V170M24 120H34M128 120H138"/>
    <path d="M24 82l-12-4v9l12 1M138 82l12-4v9l-12 1"/>
  </g>;
}

export function SedanOutline() {
  return <g>
    <g transform="translate(24 40)"><SedanSide/></g>
    <g transform="translate(975 40) scale(-1 1)"><SedanSide/></g>
    <g transform="translate(430 38)"><SedanEnd/></g>
    <g transform="translate(430 268)"><SedanEnd rear/></g>
    <g transform="translate(260 266)"><SedanTop/></g>
  </g>;
}
