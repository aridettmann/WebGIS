// Colour wheel (hue and saturation), brightness slider and hex box.
import { useEffect, useRef, useState, type PointerEvent, type ReactElement } from 'react';
import { hexToHsv, hsvToHex, hsvToRgb, normaliseHex, type Hsv } from './color';

const SIZE = 168;
const RADIUS = SIZE / 2;

function drawWheel(canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const image = ctx.createImageData(SIZE, SIZE);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const dx = x - RADIUS + 0.5;
      const dy = y - RADIUS + 0.5;
      const s = Math.hypot(dx, dy) / RADIUS;
      if (s > 1) continue;
      const h = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
      const [r, g, b] = hsvToRgb({ h, s, v: 1 });
      const i = (y * SIZE + x) * 4;
      image.data.set([r, g, b, 255], i);
    }
  }
  ctx.putImageData(image, 0, 0);
}

export function ColorWheel({ value, onChange }: { value: string; onChange: (hex: string) => void }): ReactElement {
  const canvas = useRef<HTMLCanvasElement>(null);
  // Hue and saturation are kept locally because black and greys do not carry them.
  const [hsv, setHsv] = useState<Hsv>(() => hexToHsv(value));
  const [text, setText] = useState(value);

  useEffect(() => {
    if (canvas.current) drawWheel(canvas.current);
  }, []);

  useEffect(() => {
    setText(value);
    setHsv((current) => (hsvToHex(current) === value ? current : hexToHsv(value)));
  }, [value]);

  const update = (next: Hsv): void => {
    setHsv(next);
    onChange(hsvToHex(next));
  };

  const pick = (e: PointerEvent<HTMLDivElement>): void => {
    const box = e.currentTarget.getBoundingClientRect();
    const dx = e.clientX - box.left - RADIUS;
    const dy = e.clientY - box.top - RADIUS;
    const h = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
    update({ ...hsv, h, s: Math.min(1, Math.hypot(dx, dy) / RADIUS) });
  };

  const angle = (hsv.h * Math.PI) / 180;
  const commitText = (): void => {
    const hex = normaliseHex(text);
    if (hex) onChange(hex);
    else setText(value);
  };

  return (
    <div className="color-wheel">
      <div
        className="color-wheel__disc"
        style={{ width: SIZE, height: SIZE }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          pick(e);
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) pick(e);
        }}
      >
        <canvas ref={canvas} width={SIZE} height={SIZE} />
        <div className="color-wheel__shade" style={{ opacity: 1 - hsv.v }} />
        <div
          className="color-wheel__marker"
          style={{
            left: RADIUS + Math.cos(angle) * hsv.s * RADIUS,
            top: RADIUS + Math.sin(angle) * hsv.s * RADIUS,
            background: value,
          }}
        />
      </div>
      <div className="color-wheel__controls">
        <label className="field">
          <span className="field__label">Brightness</span>
          <input
            type="range"
            className="slider"
            min={0}
            max={100}
            value={Math.round(hsv.v * 100)}
            onChange={(e) => update({ ...hsv, v: Number(e.target.value) / 100 })}
          />
        </label>
        <label className="field">
          <span className="field__label">Hex</span>
          <span className="hex-input">
            <span className="hex-input__preview" style={{ background: value }} />
            <input
              className="input"
              value={text}
              spellCheck={false}
              maxLength={7}
              onChange={(e) => setText(e.target.value)}
              onBlur={commitText}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitText();
              }}
            />
          </span>
        </label>
      </div>
    </div>
  );
}
