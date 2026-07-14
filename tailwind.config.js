/** @type {import('tailwindcss').Config} */
export default {
  content: ['./src/renderer/**/*.{js,ts,jsx,tsx,html}'],
  theme: {
    extend: {
      colors: {
        // 暖墨写作台：少霓虹、少玻璃感
        ink: {
          50: '#f4f1ea',
          100: '#e8e2d6',
          200: '#cfc6b4',
          300: '#a89f8c',
          400: '#7d7566',
          500: '#5c564c',
          600: '#3f3b35',
          700: '#2c2925',
          800: '#1f1d1a',
          900: '#161412',
          950: '#0f0e0c'
        },
        surface: {
          50: '#f4f1ea',
          100: '#e8e2d6',
          200: '#cfc6b4',
          800: '#2c2925',
          900: '#1f1d1a',
          950: '#161412'
        },
        accent: {
          DEFAULT: '#b8953d',
          soft: '#d4bc78',
          dim: '#7a6430'
        },
        paper: {
          DEFAULT: '#1a1815',
          raised: '#221f1b',
          line: 'rgba(212, 196, 160, 0.12)'
        }
      },
      fontFamily: {
        sans: [
          '"Segoe UI"',
          '"PingFang SC"',
          '"Microsoft YaHei"',
          'system-ui',
          'sans-serif'
        ],
        mono: ['"Cascadia Code"', 'Consolas', 'monospace'],
        serif: ['"Source Han Serif SC"', '"Noto Serif SC"', 'Georgia', 'serif']
      },
      boxShadow: {
        panel: 'inset 0 1px 0 rgba(255,245,220,0.04)'
      }
    }
  },
  plugins: []
}