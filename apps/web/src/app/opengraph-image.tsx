import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ImageResponse } from 'next/og';

export const runtime = 'nodejs';
export const alt = 'Barakah Suite: run your business, build financial credibility';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default async function OpenGraphImage() {
  const logo = await readFile(join(process.cwd(), 'public', 'icon-512.png'));

  return new ImageResponse(
    (
      <div
        style={{
          alignItems: 'center',
          backgroundColor: '#f4f7f5',
          color: '#163e2d',
          display: 'flex',
          height: '100%',
          padding: '72px 76px',
          position: 'relative',
          width: '100%',
        }}
      >
        <div
          style={{
            backgroundColor: '#1f6b45',
            bottom: 0,
            left: 0,
            position: 'absolute',
            top: 0,
            width: 16,
          }}
        />
        <div style={{ alignItems: 'center', display: 'flex', gap: 48, width: '100%' }}>
          <img
            alt=""
            height={192}
            src={`data:image/png;base64,${logo.toString('base64')}`}
            width={192}
          />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
            <div
              style={{
                color: '#1f6b45',
                fontSize: 22,
                fontWeight: 700,
                letterSpacing: 2,
              }}
            >
              BARAKAH SUITE
            </div>
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                fontSize: 54,
                fontWeight: 700,
                lineHeight: 1.12,
              }}
            >
              <span>Run your business.</span>
              <span>Build financial credibility.</span>
            </div>
            <div style={{ color: '#52675b', fontSize: 23, lineHeight: 1.4 }}>
              Accounting, stock, staff and zakah for Nigerian small businesses.
            </div>
            <div style={{ backgroundColor: '#d8a82e', height: 5, marginTop: 4, width: 88 }} />
          </div>
        </div>
      </div>
    ),
    size,
  );
}
