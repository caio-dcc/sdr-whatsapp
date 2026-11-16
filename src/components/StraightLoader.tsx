'use client';

import React, { type CSSProperties } from 'react';

export type StraightLoaderStatus = 'working' | 'done' | 'error';

export interface StraightLoaderProps {
  label?: string;
  doneLabel?: string;
  errorLabel?: string;
  status?: StraightLoaderStatus;
  /** Lados do polígono (3–8). 4 = quadrado, 6 = hexágono, 8 = octógono. */
  sides?: number;
  /** Tamanho total em px. */
  size?: number;
  /** Espessura da linha em px. */
  thickness?: number;
  /** Tamanho do trecho aceso, de 0 a 1 (fração do perímetro). */
  arc?: number;
  /** Duração de uma volta em ms. */
  duration?: number;
  color?: string;
  doneColor?: string;
  errorColor?: string;
  /** Opacidade da trilha fixa por trás do trecho aceso. */
  trackOpacity?: number;
  fontSize?: number;
  className?: string;
  style?: CSSProperties;
}

const VIEW = 48;
const C = VIEW / 2;

const polygon = (sides: number, radius: number) => {
  const n = Math.min(8, Math.max(3, Math.round(sides)));
  // Começa girado meio passo para que o quadrado fique alinhado aos eixos.
  const start = -Math.PI / 2 - Math.PI / n;
  return Array.from({ length: n }, (_, k) => {
    const a = start + (2 * Math.PI * k) / n;
    return `${(C + radius * Math.cos(a)).toFixed(2)},${(C + radius * Math.sin(a)).toFixed(2)}`;
  }).join(' ');
};

const StraightLoader: React.FC<StraightLoaderProps> = ({
  label,
  doneLabel = 'Concluído',
  errorLabel = 'Falhou',
  status = 'working',
  sides = 4,
  size = 40,
  thickness = 3,
  arc = 0.28,
  duration = 1000,
  color = '#4b7a18',
  doneColor = '#4b7a18',
  errorColor = '#ef4444',
  trackOpacity = 0.12,
  fontSize = 14,
  className = '',
  style
}) => {
  const stroke = (thickness / size) * VIEW;
  const radius = C - stroke; // folga para o canto em miter não vazar do viewBox
  const points = polygon(sides, radius);
  const dash = Math.min(0.95, Math.max(0.05, arc)) * 100;
  const working = status === 'working';
  const markColor = status === 'error' ? errorColor : doneColor;
  const text = working ? label : status === 'done' ? doneLabel : errorLabel;

  return (
    <span
      role="status"
      aria-live="polite"
      className={`inline-flex items-center gap-2.5 leading-none${className ? ` ${className}` : ''}`}
      style={{ fontSize, ...style }}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${VIEW} ${VIEW}`}
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        {working ? (
          <>
            <polygon
              points={points}
              stroke={color}
              strokeOpacity={trackOpacity}
              strokeWidth={stroke}
              strokeLinejoin="miter"
            />
            <polygon
              className="sl-arc"
              points={points}
              pathLength={100}
              stroke={color}
              strokeWidth={stroke}
              strokeLinejoin="miter"
              strokeLinecap="butt"
              strokeDasharray={`${dash} ${100 - dash}`}
              style={duration === 1000 ? undefined : { animationDuration: `${duration}ms` }}
            />
          </>
        ) : (
          <g stroke={markColor} strokeWidth={stroke} strokeLinejoin="miter" strokeLinecap="square">
            {status === 'done' ? (
              <polyline
                points="13,25 21,33 35,16"
                pathLength={100}
                strokeDasharray="100"
                style={{ animation: 'sl-draw 280ms cubic-bezier(0.23, 1, 0.32, 1) both' }}
              />
            ) : (
              <>
                <line
                  x1="15" y1="15" x2="33" y2="33"
                  pathLength={100}
                  strokeDasharray="100"
                  style={{ animation: 'sl-draw 240ms cubic-bezier(0.23, 1, 0.32, 1) both' }}
                />
                <line
                  x1="33" y1="15" x2="15" y2="33"
                  pathLength={100}
                  strokeDasharray="100"
                  style={{ animation: 'sl-draw 240ms 100ms cubic-bezier(0.23, 1, 0.32, 1) both' }}
                />
              </>
            )}
          </g>
        )}
      </svg>
      {text ? <span className="font-medium">{text}</span> : <span className="sr-only">Carregando</span>}
    </span>
  );
};

/**
 * Só o spinner (SVG), no formato que o Loader do Mantine espera: tamanho e cor vêm das variáveis
 * --loader-size e --loader-color que o Mantine põe no elemento. É o que o tema usa em TODOS os loaders do app.
 */
export const StraightSpinner = React.forwardRef<SVGSVGElement, { className?: string; style?: CSSProperties; sides?: number }>(function StraightSpinner({ className, style, sides = 4 }, ref) {
  const stroke = 3.6; // em unidades do viewBox (48): escala junto com o tamanho
  const points = polygon(sides, C - stroke);
  return (
    <svg
      ref={ref}
      role="status"
      aria-label="Carregando"
      viewBox={`0 0 ${VIEW} ${VIEW}`}
      fill="none"
      className={className}
      style={{ display: 'block', flex: 'none', width: 'var(--loader-size)', height: 'var(--loader-size)', color: 'var(--loader-color)', ...style }}
    >
      <polygon points={points} stroke="currentColor" strokeOpacity={0.14} strokeWidth={stroke} strokeLinejoin="miter" />
      <polygon className="sl-arc" points={points} pathLength={100} stroke="currentColor" strokeWidth={stroke} strokeLinejoin="miter" strokeLinecap="butt" strokeDasharray="28 72" />
    </svg>
  );
});

export default StraightLoader;
