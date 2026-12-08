import React, { useState } from 'react';

const TOOTH_INFO = {
  1: { name: 'Upper Right 3rd Molar', cat: 'molar', roots: 3, upper: true },
  2: { name: 'Upper Right 2nd Molar', cat: 'molar', roots: 3, upper: true },
  3: { name: 'Upper Right 1st Molar', cat: 'molar', roots: 3, upper: true },
  4: { name: 'Upper Right 2nd Premolar', cat: 'premolar', roots: 2, upper: true },
  5: { name: 'Upper Right 1st Premolar', cat: 'premolar', roots: 2, upper: true },
  6: { name: 'Upper Right Canine', cat: 'canine', roots: 1, upper: true },
  7: { name: 'Upper Right Lateral Incisor', cat: 'incisor', roots: 1, upper: true },
  8: { name: 'Upper Right Central Incisor', cat: 'incisor', roots: 1, upper: true },
  9: { name: 'Upper Left Central Incisor', cat: 'incisor', roots: 1, upper: true },
  10: { name: 'Upper Left Lateral Incisor', cat: 'incisor', roots: 1, upper: true },
  11: { name: 'Upper Left Canine', cat: 'canine', roots: 1, upper: true },
  12: { name: 'Upper Left 1st Premolar', cat: 'premolar', roots: 2, upper: true },
  13: { name: 'Upper Left 2nd Premolar', cat: 'premolar', roots: 2, upper: true },
  14: { name: 'Upper Left 1st Molar', cat: 'molar', roots: 3, upper: true },
  15: { name: 'Upper Left 2nd Molar', cat: 'molar', roots: 3, upper: true },
  16: { name: 'Upper Left 3rd Molar', cat: 'molar', roots: 3, upper: true },

  32: { name: 'Lower Right 3rd Molar', cat: 'molar', roots: 2, upper: false },
  31: { name: 'Lower Right 2nd Molar', cat: 'molar', roots: 2, upper: false },
  30: { name: 'Lower Right 1st Molar', cat: 'molar', roots: 2, upper: false },
  29: { name: 'Lower Right 2nd Premolar', cat: 'premolar', roots: 1, upper: false },
  28: { name: 'Lower Right 1st Premolar', cat: 'premolar', roots: 1, upper: false },
  27: { name: 'Lower Right Canine', cat: 'canine', roots: 1, upper: false },
  26: { name: 'Lower Right Lateral Incisor', cat: 'incisor', roots: 1, upper: false },
  25: { name: 'Lower Right Central Incisor', cat: 'incisor', roots: 1, upper: false },
  24: { name: 'Lower Left Central Incisor', cat: 'incisor', roots: 1, upper: false },
  23: { name: 'Lower Left Lateral Incisor', cat: 'incisor', roots: 1, upper: false },
  22: { name: 'Lower Left Canine', cat: 'canine', roots: 1, upper: false },
  21: { name: 'Lower Left 1st Premolar', cat: 'premolar', roots: 1, upper: false },
  20: { name: 'Lower Left 2nd Premolar', cat: 'premolar', roots: 1, upper: false },
  19: { name: 'Lower Left 1st Molar', cat: 'molar', roots: 2, upper: false },
  18: { name: 'Lower Left 2nd Molar', cat: 'molar', roots: 2, upper: false },
  17: { name: 'Lower Left 3rd Molar', cat: 'molar', roots: 2, upper: false },
};

const CONDITION_COLORS = {
  healthy: { fill: '#FBF6E9', rootFill: '#EFE0BD', stroke: '#94A3B8', occlusal: '#F5EAD0', occlusalStroke: '#94A3B8', label: 'Healthy' },
  caries: { fill: '#FBF6E9', rootFill: '#EFE0BD', stroke: '#94A3B8', occlusal: '#fca5a5', occlusalStroke: '#ef4444', label: 'Caries' },
  filled: { fill: '#FBF6E9', rootFill: '#EFE0BD', stroke: '#94A3B8', occlusal: '#7dd3fc', occlusalStroke: '#0284c7', label: 'Filled' },
  crown: { fill: '#fef3c7', rootFill: '#EFE0BD', stroke: '#d97706', occlusal: '#fcd34d', occlusalStroke: '#d97706', label: 'Crown' },
  root_canal: { fill: '#FBF6E9', rootFill: '#f3e8ff', stroke: '#9333ea', occlusal: '#d8b4fe', occlusalStroke: '#9333ea', label: 'Root Canal' },
  missing: { fill: '#f1f5f9', rootFill: '#f1f5f9', stroke: '#64748b', occlusal: '#cbd5e1', occlusalStroke: '#64748b', label: 'Missing' },
  implant: { fill: '#ccfbf1', rootFill: '#ccfbf1', stroke: '#0d9488', occlusal: '#5eead4', occlusalStroke: '#0d9488', label: 'Implant' },
};

function upperCrownPath(cx, halfW, cat) {
  if (cat === 'molar') {
    // Broad crown with twin rounded cusps on the occlusal edge
    return `M ${cx - halfW + 2} 76 C ${cx - halfW - 2} 92, ${cx - halfW + 1} 114, ${cx - halfW + 5} 122 Q ${cx - halfW / 2} 127, ${cx} 121 Q ${cx + halfW / 2} 127, ${cx + halfW - 5} 122 C ${cx + halfW - 1} 114, ${cx + halfW + 2} 92, ${cx + halfW - 2} 76 Z`;
  }
  if (cat === 'premolar') {
    return `M ${cx - halfW + 2} 76 C ${cx - halfW - 1} 94, ${cx - halfW + 2} 114, ${cx - halfW + 5} 121 Q ${cx} 127, ${cx + halfW - 5} 121 C ${cx + halfW - 2} 114, ${cx + halfW + 1} 94, ${cx + halfW - 2} 76 Z`;
  }
  if (cat === 'canine') {
    // Pointed canine cusp tip
    return `M ${cx - halfW + 2} 76 C ${cx - halfW} 96, ${cx - halfW + 3} 112, ${cx} 126 C ${cx + halfW - 3} 112, ${cx + halfW} 96, ${cx + halfW - 2} 76 Z`;
  }
  // Incisor: flat incisal edge
  return `M ${cx - halfW + 3} 76 C ${cx - halfW} 94, ${cx - halfW + 1} 115, ${cx - halfW + 3} 122 L ${cx + halfW - 3} 122 C ${cx + halfW - 1} 115, ${cx + halfW} 94, ${cx + halfW - 3} 76 Z`;
}

function lowerCrownPath(cx, halfW, cat) {
  if (cat === 'molar') {
    return `M ${cx - halfW + 5} 296 Q ${cx - halfW / 2} 290, ${cx} 296 Q ${cx + halfW / 2} 290, ${cx + halfW - 5} 296 C ${cx + halfW - 1} 304, ${cx + halfW + 2} 326, ${cx + halfW - 2} 342 L ${cx - halfW + 2} 342 C ${cx - halfW - 2} 326, ${cx - halfW + 1} 304, ${cx - halfW + 5} 296 Z`;
  }
  if (cat === 'premolar') {
    return `M ${cx - halfW + 5} 296 Q ${cx} 290, ${cx + halfW - 5} 296 C ${cx + halfW - 2} 304, ${cx + halfW + 1} 324, ${cx + halfW - 2} 342 L ${cx - halfW + 2} 342 C ${cx - halfW - 1} 324, ${cx - halfW + 2} 304, ${cx - halfW + 5} 296 Z`;
  }
  if (cat === 'canine') {
    return `M ${cx} 291 C ${cx + halfW - 3} 305, ${cx + halfW} 322, ${cx + halfW - 2} 342 L ${cx - halfW + 2} 342 C ${cx - halfW} 322, ${cx - halfW + 3} 305, ${cx} 291 Z`;
  }
  return `M ${cx - halfW + 3} 295 L ${cx + halfW - 3} 295 C ${cx + halfW - 1} 304, ${cx + halfW} 324, ${cx + halfW - 3} 342 L ${cx - halfW + 3} 342 C ${cx - halfW} 324, ${cx - halfW + 1} 304, ${cx - halfW + 3} 295 Z`;
}

export default function DrawnDentalChart({ teethData = {}, onSelectTooth }) {
  const [hoveredTooth, setHoveredTooth] = useState(null);

  const upperList = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];
  const lowerList = [32, 31, 30, 29, 28, 27, 26, 25, 24, 23, 22, 21, 20, 19, 18, 17];

  const colWidth = 54;
  const startX = 62;

  const renderUpperTooth = (num, idx) => {
    const cx = startX + idx * colWidth + colWidth / 2;
    const info = TOOTH_INFO[num];
    const records = teethData[num] || [];
    const latest = records[0];
    const cond = latest?.condition || 'healthy';
    const colors = CONDITION_COLORS[cond] || CONDITION_COLORS.healthy;
    const isHovered = hoveredTooth === num;
    const isMissing = cond === 'missing';

    const toothW = info.cat === 'molar' ? 44 : info.cat === 'premolar' ? 36 : info.cat === 'canine' ? 32 : 30;
    const halfW = toothW / 2;

    return (
      <g
        key={num}
        className="cursor-pointer transition-all duration-150"
        onMouseEnter={() => setHoveredTooth(num)}
        onMouseLeave={() => setHoveredTooth(null)}
        onClick={() => onSelectTooth({ num, name: info.name })}
      >
        <rect
          x={cx - colWidth / 2 + 2}
          y="10"
          width={colWidth - 4}
          height="186"
          rx="12"
          fill={isHovered ? 'rgba(11, 149, 140, 0.12)' : 'transparent'}
          stroke={isHovered ? '#0b958c' : 'transparent'}
          strokeWidth="1.5"
        />

        {!isMissing ? (
          info.cat === 'molar' ? (
            <g fill={colors.rootFill} stroke={colors.stroke} strokeWidth="1.5">
              <path d={`M ${cx - 14} 76 C ${cx - 20} 55, ${cx - 16} 28, ${cx - 10} 25 C ${cx - 6} 28, ${cx - 8} 50, ${cx - 6} 76 Z`} />
              <path d={`M ${cx - 4} 76 C ${cx - 5} 50, ${cx - 3} 25, ${cx} 22 C ${cx + 3} 25, ${cx + 5} 50, ${cx + 4} 76 Z`} />
              <path d={`M ${cx + 6} 76 C ${cx + 8} 50, ${cx + 6} 28, ${cx + 10} 25 C ${cx + 16} 28, ${cx + 20} 55, ${cx + 14} 76 Z`} />
            </g>
          ) : info.cat === 'canine' ? (
            <path
              d={`M ${cx - 10} 78 C ${cx - 8} 45, ${cx - 3} 20, ${cx} 18 C ${cx + 3} 20, ${cx + 8} 45, ${cx + 10} 78 Z`}
              fill={colors.rootFill}
              stroke={colors.stroke}
              strokeWidth="1.5"
            />
          ) : (
            <path
              d={`M ${cx - 9} 78 C ${cx - 7} 48, ${cx - 2} 24, ${cx} 22 C ${cx + 2} 24, ${cx + 7} 48, ${cx + 9} 78 Z`}
              fill={colors.rootFill}
              stroke={colors.stroke}
              strokeWidth="1.5"
            />
          )
        ) : null}

        {!isMissing ? (
          <g fill={colors.fill === '#FBF6E9' ? 'url(#ivoryCrownGrad)' : colors.fill} stroke={colors.stroke} strokeWidth="1.5">
            <path d={upperCrownPath(cx, halfW, info.cat)} />
            <path
              d={`M ${cx - halfW + 6} 84 Q ${cx} 87 ${cx + halfW - 6} 84`}
              fill="none"
              stroke={colors.stroke}
              strokeWidth="0.8"
              opacity="0.55"
            />
          </g>
        ) : null}

        {!isMissing ? (
          <g>
            <ellipse
              cx={cx}
              cy="152"
              rx={halfW - 2}
              ry="16"
              fill={cond === 'caries' || cond === 'filled' ? colors.occlusal : colors.fill}
              stroke={colors.occlusalStroke}
              strokeWidth="1.5"
            />
            {info.cat === 'molar' ? (
              <g stroke={colors.occlusalStroke} strokeWidth="1" fill={colors.occlusal}>
                <circle cx={cx} cy="152" r="5" />
                <line x1={cx - halfW + 4} y1="152" x2={cx + halfW - 4} y2="152" />
                <line x1={cx} y1="138" x2={cx} y2="166" />
              </g>
            ) : info.cat === 'premolar' ? (
              <g stroke={colors.occlusalStroke} strokeWidth="1" fill={colors.occlusal}>
                <line x1={cx - halfW + 5} y1="152" x2={cx + halfW - 5} y2="152" />
                <circle cx={cx} cy="152" r="3" />
              </g>
            ) : (
              <line
                x1={cx - halfW + 4}
                y1="152"
                x2={cx + halfW - 4}
                y2="152"
                stroke={colors.occlusalStroke}
                strokeWidth="2"
              />
            )}
          </g>
        ) : null}

        {isMissing && (
          <g stroke="#ef4444" strokeWidth="2.5" opacity="0.85">
            <line x1={cx - halfW} y1="30" x2={cx + halfW} y2="165" />
            <line x1={cx + halfW} y1="30" x2={cx - halfW} y2="165" />
          </g>
        )}

        <text
          x={cx}
          y="192"
          textAnchor="middle"
          fontSize="12"
          fontWeight="bold"
          fontFamily="ui-monospace, monospace"
          fill={isHovered ? '#0b958c' : latest && cond !== 'healthy' ? colors.occlusalStroke : '#334155'}
        >
          {num}
        </text>
      </g>
    );
  };

  const renderLowerTooth = (num, idx) => {
    const cx = startX + idx * colWidth + colWidth / 2;
    const info = TOOTH_INFO[num];
    const records = teethData[num] || [];
    const latest = records[0];
    const cond = latest?.condition || 'healthy';
    const colors = CONDITION_COLORS[cond] || CONDITION_COLORS.healthy;
    const isHovered = hoveredTooth === num;
    const isMissing = cond === 'missing';

    const toothW = info.cat === 'molar' ? 44 : info.cat === 'premolar' ? 36 : info.cat === 'canine' ? 32 : 28;
    const halfW = toothW / 2;

    return (
      <g
        key={num}
        className="cursor-pointer transition-all duration-150"
        onMouseEnter={() => setHoveredTooth(num)}
        onMouseLeave={() => setHoveredTooth(null)}
        onClick={() => onSelectTooth({ num, name: info.name })}
      >
        <rect
          x={cx - colWidth / 2 + 2}
          y="215"
          width={colWidth - 4}
          height="195"
          rx="12"
          fill={isHovered ? 'rgba(11, 149, 140, 0.12)' : 'transparent'}
          stroke={isHovered ? '#0b958c' : 'transparent'}
          strokeWidth="1.5"
        />

        <text
          x={cx}
          y="230"
          textAnchor="middle"
          fontSize="12"
          fontWeight="bold"
          fontFamily="ui-monospace, monospace"
          fill={isHovered ? '#0b958c' : latest && cond !== 'healthy' ? colors.occlusalStroke : '#334155'}
        >
          {num}
        </text>

        {!isMissing ? (
          <g>
            <ellipse
              cx={cx}
              cy="265"
              rx={halfW - 2}
              ry="16"
              fill={cond === 'caries' || cond === 'filled' ? colors.occlusal : colors.fill}
              stroke={colors.occlusalStroke}
              strokeWidth="1.5"
            />
            {info.cat === 'molar' ? (
              <g stroke={colors.occlusalStroke} strokeWidth="1" fill={colors.occlusal}>
                <circle cx={cx} cy="265" r="5" />
                <line x1={cx - halfW + 4} y1="265" x2={cx + halfW - 4} y2="265" />
                <line x1={cx} y1="251" x2={cx} y2="279" />
              </g>
            ) : info.cat === 'premolar' ? (
              <g stroke={colors.occlusalStroke} strokeWidth="1" fill={colors.occlusal}>
                <line x1={cx - halfW + 5} y1="265" x2={cx + halfW - 5} y2="265" />
                <circle cx={cx} cy="265" r="3" />
              </g>
            ) : (
              <line
                x1={cx - halfW + 4}
                y1="265"
                x2={cx + halfW - 4}
                y2="265"
                stroke={colors.occlusalStroke}
                strokeWidth="2"
              />
            )}
          </g>
        ) : null}

        {!isMissing ? (
          <g fill={colors.fill === '#FBF6E9' ? 'url(#ivoryCrownGrad)' : colors.fill} stroke={colors.stroke} strokeWidth="1.5">
            <path d={lowerCrownPath(cx, halfW, info.cat)} />
            <path
              d={`M ${cx - halfW + 6} 334 Q ${cx} 331 ${cx + halfW - 6} 334`}
              fill="none"
              stroke={colors.stroke}
              strokeWidth="0.8"
              opacity="0.55"
            />
          </g>
        ) : null}

        {!isMissing ? (
          info.cat === 'molar' ? (
            <g fill={colors.rootFill} stroke={colors.stroke} strokeWidth="1.5">
              <path d={`M ${cx - 12} 342 C ${cx - 16} 365, ${cx - 14} 390, ${cx - 8} 395 C ${cx - 4} 390, ${cx - 4} 365, ${cx - 2} 342 Z`} />
              <path d={`M ${cx + 2} 342 C ${cx + 4} 365, ${cx + 4} 390, ${cx + 8} 395 C ${cx + 14} 390, ${cx + 16} 365, ${cx + 12} 342 Z`} />
            </g>
          ) : info.cat === 'canine' ? (
            <path
              d={`M ${cx - 9} 342 C ${cx - 8} 370, ${cx - 2} 398, ${cx} 402 C ${cx + 2} 398, ${cx + 8} 370, ${cx + 9} 342 Z`}
              fill={colors.rootFill}
              stroke={colors.stroke}
              strokeWidth="1.5"
            />
          ) : (
            <path
              d={`M ${cx - 8} 342 C ${cx - 7} 365, ${cx - 2} 392, ${cx} 398 C ${cx + 2} 392, ${cx + 7} 365, ${cx + 8} 342 Z`}
              fill={colors.rootFill}
              stroke={colors.stroke}
              strokeWidth="1.5"
            />
          )
        ) : null}

        {isMissing && (
          <g stroke="#ef4444" strokeWidth="2.5" opacity="0.85">
            <line x1={cx - halfW} y1="250" x2={cx + halfW} y2="395" />
            <line x1={cx + halfW} y1="250" x2={cx - halfW} y2="395" />
          </g>
        )}
      </g>
    );
  };

  return (
    <div className="bg-white rounded-3xl p-4 border border-slate-200 shadow-sm space-y-3">
      <div className="w-full min-w-0">
        <svg
          viewBox="0 0 988 420"
          preserveAspectRatio="xMidYMid meet"
          style={{ width: '100%', height: 'auto', maxHeight: '62vh', display: 'block' }}
          className="select-none"
        >
          <defs>
            <linearGradient id="ivoryCrownGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#FFFDF7" />
              <stop offset="100%" stopColor="#EFE0BD" />
            </linearGradient>
          </defs>

          <line x1="20" y1="205" x2="968" y2="205" stroke="#94a3b8" strokeWidth="1.5" />

          <text x="10" y="190" textAnchor="start" fontSize="11" fontWeight="bold" fill="#64748b">
            Patient&apos;s
          </text>
          <text x="10" y="222" textAnchor="start" fontSize="11" fontWeight="bold" fill="#64748b">
            right
          </text>

          <text x="978" y="190" textAnchor="end" fontSize="11" fontWeight="bold" fill="#64748b">
            Patient&apos;s
          </text>
          <text x="978" y="222" textAnchor="end" fontSize="11" fontWeight="bold" fill="#64748b">
            left
          </text>

          {upperList.map((num, idx) => renderUpperTooth(num, idx))}
          {lowerList.map((num, idx) => renderLowerTooth(num, idx))}
        </svg>
      </div>

      <div className="h-7 flex items-center justify-between text-xs px-2 text-slate-500 border-t border-slate-100 pt-2">
        {hoveredTooth ? (
          <div className="flex items-center gap-2">
            <span className="font-bold text-teal-700 bg-teal-50 px-2 py-0.5 rounded font-mono">
              Tooth #{hoveredTooth}
            </span>
            <span className="font-semibold text-slate-800">
              {TOOTH_INFO[hoveredTooth]?.name}
            </span>
            {teethData[hoveredTooth] && teethData[hoveredTooth][0] && (
              <span className="text-amber-600 font-medium">
                • Status: {teethData[hoveredTooth][0].condition} ({teethData[hoveredTooth][0].surface || 'Whole'})
              </span>
            )}
          </div>
        ) : (
          <span className="text-slate-400">
            Hover over any tooth to view details, click to record diagnosis or add to treatment plan.
          </span>
        )}

        <span className="text-[11px] text-slate-400">
          Upper Maxillary (1-16) • Lower Mandibular (32-17)
        </span>
      </div>
    </div>
  );
}
