import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Drafting-table tactile industrial palette (Dieter Rams / modern CAD)
        canvas: {
          bg: '#F4F3EF',
          surface: '#FFFFFF',
          panel: '#EAE8E1',
          border: '#D4D1C7',
          borderStrong: '#B4B0A4',
        },
        ink: {
          primary: '#1E1F1D',
          secondary: '#52544F',
          muted: '#7E8078',
        },
        layer: {
          structure: '#373A36',
          electrical: '#0284C7',
          data: '#15803D',
          plumbingCold: '#1D4ED8',
          plumbingHot: '#DC2626',
          plumbingDrain: '#475569',
          heating: '#EA580C',
          gas: '#CA8A04',
          furniture: '#78716C',
          annotations: '#57534E',
        },
        status: {
          ok: '#15803D',
          warn: '#B45309',
          error: '#B91C1C',
        },
      },
      fontFamily: {
        sans: ['Inter', 'Segoe UI', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'Cascadia Code', 'Consolas', 'monospace'],
      },
    },
  },
  plugins: [],
};

export default config;
