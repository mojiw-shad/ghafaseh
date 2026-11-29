/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  darkMode: ['selector', '[data-theme="dark"]'],
  theme: {
    extend: {
      colors: {
        paper: 'var(--paper)',
        'paper-2': 'var(--paper-2)',
        card: 'var(--card)',
        ink: 'var(--ink)',
        'ink-2': 'var(--ink-2)',
        'ink-3': 'var(--ink-3)',
        line: 'var(--line)',
        primary: 'var(--primary)',
        'primary-text': 'var(--primary-text)',
        accent: 'var(--accent)',
        sage: 'var(--sage)',
        sky: 'var(--sky)',
        danger: 'var(--danger)',
        'wood-1': 'var(--wood-1)',
        'wood-2': 'var(--wood-2)',
        'wood-3': 'var(--wood-3)',
        'wood-bg': 'var(--wood-bg)',
      },
      fontFamily: {
        sans: ['Vazirmatn', 'system-ui', '-apple-system', 'sans-serif'],
        serif: ['Lora', 'Georgia', 'serif'],
      },
      borderRadius: {
        chip: '8px',
        card: '14px',
        sheet: '22px',
      },
      boxShadow: {
        subtle: '0 1px 2px rgba(59,42,32,.08)',
        card: '0 1px 2px rgba(59,42,32,.08), 0 8px 24px rgba(59,42,32,.10)',
        float: '0 12px 32px rgba(59,42,32,.18)',
      },
    },
  },
  plugins: [],
};
