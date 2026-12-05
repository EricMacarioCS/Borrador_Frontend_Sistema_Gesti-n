/** Ilustración del acceso: dulcería y cine flotando entre nubes, en los azules de la marca. Solo decorativa. */
export default function LoginArt() {
  return (
    <svg className="login-art" viewBox="0 0 520 600" role="presentation" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="la-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#5b7bff" />
          <stop offset="1" stopColor="#2a46d8" />
        </linearGradient>
        <linearGradient id="la-bucket" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="1" stopColor="#dfe6ff" />
        </linearGradient>
        <radialGradient id="la-sun" cx=".5" cy=".5" r=".5">
          <stop offset="0" stopColor="#ffffff" stopOpacity=".55" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* Forma curva de fondo, como una gota grande */}
      <path d="M60 120 C 60 40, 200 10, 300 40 C 420 75, 500 150, 480 280 C 462 400, 380 470, 250 470 C 120 470, 40 400, 46 290 C 50 220, 60 180, 60 120 Z" fill="url(#la-sky)" opacity=".55" />
      <circle cx="360" cy="120" r="110" fill="url(#la-sun)" />

      {/* Rollo de película (flota despacio) */}
      <g className="la-float la-f2">
        <circle cx="390" cy="120" r="46" fill="#1a2a8a" />
        <circle cx="390" cy="120" r="40" fill="#22379f" />
        {[0, 72, 144, 216, 288].map(a => (
          <circle key={a} cx={390 + 22 * Math.cos(a * Math.PI / 180)} cy={120 + 22 * Math.sin(a * Math.PI / 180)} r="9" fill="#8fa5ff" />
        ))}
        <circle cx="390" cy="120" r="6" fill="#dfe6ff" />
        <path d="M430 140 C 470 160, 480 210, 455 240" stroke="#1a2a8a" strokeWidth="14" fill="none" strokeLinecap="round" />
        <path d="M430 140 C 470 160, 480 210, 455 240" stroke="#8fa5ff" strokeWidth="3" strokeDasharray="5 7" fill="none" />
      </g>

      {/* Boleto */}
      <g className="la-float la-f3" transform="rotate(-14 120 150)">
        <path d="M70 120 h110 a10 10 0 0 0 0 20 v0 a10 10 0 0 0 0 20 h-110 a10 10 0 0 0 0 -20 a10 10 0 0 0 0 -20 Z" fill="#ffffff" />
        <path d="M78 128 h94 v24 h-94 Z" fill="none" stroke="#2f4bff" strokeWidth="2" strokeDasharray="4 4" />
        <text x="125" y="146" textAnchor="middle" fontFamily="Barlow Condensed, sans-serif" fontWeight="800" fontSize="15" fill="#1a2a8a">ADMIT ONE</text>
      </g>

      {/* Palomitas, protagonista */}
      <g className="la-float la-f1">
        <g fill="#fff">
          <circle cx="215" cy="250" r="26" /><circle cx="250" cy="232" r="30" /><circle cx="290" cy="240" r="28" />
          <circle cx="322" cy="258" r="24" /><circle cx="232" cy="272" r="22" /><circle cx="300" cy="275" r="22" />
        </g>
        <g fill="#c9d4ff">
          <circle cx="240" cy="246" r="8" /><circle cx="285" cy="252" r="7" /><circle cx="312" cy="268" r="6" />
        </g>
        <path d="M200 280 L340 280 L320 430 Q 270 445 220 430 Z" fill="url(#la-bucket)" />
        <path d="M222 280 L235 434 M256 280 L260 440 M290 280 L284 440 M322 280 L308 434" stroke="#2f4bff" strokeWidth="13" />
        <rect x="196" y="272" width="148" height="16" rx="8" fill="#ffffff" />
        <rect x="240" y="330" width="60" height="44" rx="10" fill="#1a2a8a" />
        <path d="M262 342 l14 10 l-14 10 Z" fill="#fff" />
      </g>

      {/* Claqueta */}
      <g className="la-float la-f2" transform="rotate(10 120 330)">
        <rect x="70" y="318" width="100" height="70" rx="8" fill="#1a2a8a" />
        <path d="M66 300 l104 -14 l4 22 l-104 14 Z" fill="#fff" />
        <path d="M80 299 l14 18 M104 295 l14 18 M128 292 l14 18 M152 289 l12 16" stroke="#1a2a8a" strokeWidth="8" />
        <rect x="84" y="334" width="72" height="6" rx="3" fill="#8fa5ff" /><rect x="84" y="350" width="50" height="6" rx="3" fill="#8fa5ff" />
      </g>

      {/* Destellos */}
      <g fill="#fff" className="la-twinkle">
        <path d="M455 300 l4 10 l10 4 l-10 4 l-4 10 l-4 -10 l-10 -4 l10 -4 Z" />
        <path d="M60 220 l3 7 l7 3 l-7 3 l-3 7 l-3 -7 l-7 -3 l7 -3 Z" />
        <path d="M190 70 l3 7 l7 3 l-7 3 l-3 7 l-3 -7 l-7 -3 l7 -3 Z" />
      </g>

      {/* Nubes al pie */}
      <g fill="#ffffff">
        <path d="M0 540 C 30 490, 100 490, 120 520 C 140 470, 230 470, 250 520 C 280 480, 360 485, 380 530 C 420 500, 500 505, 520 545 L520 600 L0 600 Z" opacity=".95" />
        <path d="M-10 560 C 40 520, 110 530, 140 560 C 190 530, 260 540, 290 565 L290 600 L-10 600 Z" fill="#e8edff" />
      </g>
    </svg>
  )
}
