/** @type {import('tailwindcss').Config} */
globalThis.tailwind = globalThis.tailwind || {};
globalThis.tailwind.config = {
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        'light-primary': '#000000',
        'light-on-primary': '#FFFFFF',
        'light-surface': '#FFFFFF',
        'light-on-surface': '#000000',
        'light-surface-container-low': '#F5F5F5',
        'light-surface-container': '#EBEBEB',
        'light-on-surface-variant': '#525252',
        'light-outline': '#000000',
        'light-outline-variant': '#D4D4D4',
        'dark-primary': '#FFFFFF',
        'dark-on-primary': '#000000',
        'dark-surface': '#000000',
        'dark-on-surface': '#FFFFFF',
        'dark-surface-container-low': '#121212',
        'dark-surface-container': '#1E1E1E',
        'dark-on-surface-variant': '#A3A3A3',
        'dark-outline': '#FFFFFF',
        'dark-outline-variant': '#333333',
        'signal': '#FF2A00',
        'on-signal': '#FFFFFF',
      },
      borderRadius: {
        'none': '0px',
        'sm': '2px',
        'DEFAULT': '2px',
        'md': '2px',
        'lg': '4px',
      },
      spacing: {
        'xs': '4px',
        'sm': '8px',
        'md': '16px',
        'lg': '24px',
        'xl': '32px',
        '2xl': '48px',
      },
      fontFamily: {
        'display': ['"IBM Plex Mono"', 'sans-serif'],
        'headline': ['"IBM Plex Mono"', 'sans-serif'],
        'title': ['"IBM Plex Mono"', 'sans-serif'],
        'body': ['"IBM Plex Mono"', 'sans-serif'],
        'label': ['"IBM Plex Mono"', 'sans-serif'],
      },
      fontSize: {
        'display-lg': ['40px', { lineHeight: '44px', letterSpacing: '-0.02em', fontWeight: '500' }],
        'display-lg-mobile': ['32px', { lineHeight: '36px', letterSpacing: '-0.02em', fontWeight: '500' }],
        'headline-lg': ['28px', { lineHeight: '34px', letterSpacing: '-0.02em', fontWeight: '500' }],
        'headline-md': ['20px', { lineHeight: '26px', letterSpacing: '-0.01em', fontWeight: '500' }],
        'title-md': ['15px', { lineHeight: '22px', letterSpacing: '0em', fontWeight: '600' }],
        'body-md': ['13px', { lineHeight: '20px', letterSpacing: '0em', fontWeight: '400' }],
        'label-lg': ['13px', { lineHeight: '18px', letterSpacing: '0.01em', fontWeight: '500' }],
        'label-sm': ['12px', { lineHeight: '16px', letterSpacing: '0.04em', fontWeight: '500' }],
      },
      transitionDuration: {
        'state-change': '100ms',
        'surface-enter': '160ms',
        'hold-confirm': '1200ms',
      },
      transitionDelay: {
        'state-change': '0ms',
        'surface-enter': '0ms',
        'hold-confirm': '0ms',
      },
      transitionTimingFunction: {
        'state-change': 'ease-out',
        'surface-enter': 'cubic-bezier(0.2, 0, 0, 1)',
        'hold-confirm': 'cubic-bezier(0.23, 1, 0.32, 1)',
      },
    },
  },
};
if (typeof module !== 'undefined') module.exports = globalThis.tailwind.config;
