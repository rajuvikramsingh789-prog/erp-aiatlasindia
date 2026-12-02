/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        canvas: {
          light: '#FAF9F6',
          muted: '#F8F7F4',
          subtle: '#F1F5F9',
        },
        charcoal: {
          DEFAULT: '#1E293B',
          deep: '#0F172A',
          muted: '#475569',
          light: '#64748B',
        },
        emerald: {
          DEFAULT: '#0F766E',
          deep: '#115E59',
          dark: '#134E4A',
          light: '#0D9488',
          tint: '#F0FDFA',
          subtle: '#CCFBF1',
        },
        amber: {
          DEFAULT: '#D97706',
          deep: '#B45309',
          light: '#F59E0B',
          tint: '#FFFBEB',
          subtle: '#FEF3C7',
        },
        border: {
          subtle: '#E2E8F0',
          focus: '#CBD5E1',
        }
      },
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', 'Inter', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['"JetBrains Mono"', '"Space Mono"', 'monospace'],
      },
      boxShadow: {
        'card': '0 1px 3px 0 rgba(15, 23, 42, 0.05), 0 1px 2px -1px rgba(15, 23, 42, 0.05)',
        'card-hover': '0 8px 24px -4px rgba(15, 23, 42, 0.08), 0 4px 8px -4px rgba(15, 23, 42, 0.03)',
        'elevated': '0 20px 25px -5px rgba(15, 23, 42, 0.08), 0 8px 10px -6px rgba(15, 23, 42, 0.03)',
      }
    },
  },
  plugins: [],
};
