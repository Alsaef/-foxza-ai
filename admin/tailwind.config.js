/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: { extend: { colors: {
    fox: { bg:'#000000', panel:'#0a0f0c', panel2:'#0f1812', green:'#00f26b', green2:'#00c455', muted:'#7f9a88', red:'#ff3d57' },
  }, fontFamily: { sans: ['system-ui','-apple-system','"Segoe UI"','"Noto Sans Bengali"','sans-serif'] } } },
  plugins: [],
};
