/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: { sans: ['"Inter Variable"', '"Noto Sans Tamil"', 'system-ui', 'sans-serif'] },
      colors: {
        bg: { DEFAULT: '#080B09', 2: '#0D120F' },
        card: { DEFAULT: '#111914', up: '#151F18' },
        em: { DEFAULT: '#00D084', 2: '#00A86B', mute: '#174C36' },
        ink: { DEFAULT: '#F4F7F5', 2: '#929F97' },
        line: '#25352C',
        warn: '#F5B942',
        err: '#F06464',
      },
      keyframes: { fadein: { '0%': { opacity: '0', transform: 'translateY(4px)' }, '100%': { opacity: '1', transform: 'none' } } },
      animation: { fadein: 'fadein .25s ease-out' },
    },
  },
  plugins: [],
};
