/** @type {import('tailwindcss').Config} */
module.exports = {
    darkMode: ["class"],
    content: ["./index.html", "./src/**/*.{ts,tsx,js,jsx}"],
  theme: {
  	extend: {
  		fontFamily: {
  			sans: ['Inter', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'Roboto', 'system-ui', 'sans-serif'],
  			display: ['Plus Jakarta Sans', 'Inter', '-apple-system', 'Segoe UI', 'sans-serif'],
  		},
  		borderRadius: {
  			'2xl': '1.25rem',
  			'3xl': '1.75rem',
  			lg: 'var(--radius)',
  			md: 'calc(var(--radius) - 2px)',
  			sm: 'calc(var(--radius) - 4px)',
  		},
  		boxShadow: {
  			/* soft, layered, ink-tinted elevation */
  			sm: '0 1px 2px rgba(17,20,33,0.05)',
  			DEFAULT: '0 1px 2px rgba(17,20,33,0.04), 0 4px 14px -6px rgba(17,20,33,0.08)',
  			md: '0 2px 4px rgba(17,20,33,0.04), 0 12px 28px -10px rgba(17,20,33,0.14)',
  			lg: '0 4px 8px rgba(17,20,33,0.05), 0 22px 44px -16px rgba(17,20,33,0.20)',
  			xl: '0 8px 16px rgba(17,20,33,0.07), 0 32px 64px -20px rgba(17,20,33,0.28)',
  			'2xl': '0 40px 80px -24px rgba(11,13,20,0.45)',
  			gold: '0 8px 22px -8px rgba(193,141,42,0.55)',
  			'apple-sm': '0 1px 2px rgba(17,20,33,0.06)',
  			'apple':    '0 1px 2px rgba(17,20,33,0.04), 0 4px 14px -6px rgba(17,20,33,0.08)',
  			'apple-md': '0 2px 4px rgba(17,20,33,0.04), 0 12px 28px -10px rgba(17,20,33,0.14)',
  			'apple-lg': '0 4px 8px rgba(17,20,33,0.05), 0 22px 44px -16px rgba(17,20,33,0.20)',
  		},
  		colors: {
  			/* Brand: obsidian and gold, from the Maxvolt One mark */
  			ink:  { 50: '#f4f5f8', 100: '#e7e9f0', 200: '#cbd0dd', 300: '#9aa2b8', 400: '#6a7391', 500: '#4a5270', 600: '#343c57', 700: '#252c43', 800: '#181d2f', 900: '#10141f', 950: '#0a0c13' },
  			gold: { 50: '#fdf9ee', 100: '#f9efd1', 200: '#f2dd9f', 300: '#eac76c', 400: '#e0ae45', 500: '#c9922b', 600: '#a97420', 700: '#87581d', 800: '#70481f', 900: '#5f3d1e', 950: '#36200d' },
  			/* the pages use these names for buttons, links and headings: re-tuned to a deeper, quieter family */
  			blue:   { 50: '#f2f5fb', 100: '#e2e9f7', 200: '#c7d5ee', 300: '#9db4e0', 400: '#6a8ac9', 500: '#4467ac', 600: '#2f4d8c', 700: '#283f72', 800: '#233660', 900: '#1d2b4b', 950: '#121b31' },
  			indigo: { 50: '#f3f4fb', 100: '#e6e8f6', 200: '#ced3ee', 300: '#a9b1df', 400: '#7f89c9', 500: '#5b65ad', 600: '#444d8f', 700: '#383f75', 800: '#2f355f', 900: '#272c4c', 950: '#181b31' },
  			gray:   { 50: '#f9f8f6', 100: '#f2f0ec', 200: '#e7e4dd', 300: '#d5d0c6', 400: '#a39d92', 500: '#756f66', 600: '#57524b', 700: '#413d38', 800: '#2a2724', 900: '#1a1815', 950: '#0e0d0b' },
  			slate:  { 50: '#f7f8fa', 100: '#eef0f4', 200: '#e0e3ea', 300: '#c9ced9', 400: '#949cae', 500: '#646d83', 600: '#485065', 700: '#343b4e', 800: '#1f2434', 900: '#141824', 950: '#0b0d14' },
  			background: 'hsl(var(--background))',
  			foreground: 'hsl(var(--foreground))',
  			card: {
  				DEFAULT: 'hsl(var(--card))',
  				foreground: 'hsl(var(--card-foreground))'
  			},
  			popover: {
  				DEFAULT: 'hsl(var(--popover))',
  				foreground: 'hsl(var(--popover-foreground))'
  			},
  			primary: {
  				DEFAULT: 'hsl(var(--primary))',
  				foreground: 'hsl(var(--primary-foreground))'
  			},
  			secondary: {
  				DEFAULT: 'hsl(var(--secondary))',
  				foreground: 'hsl(var(--secondary-foreground))'
  			},
  			muted: {
  				DEFAULT: 'hsl(var(--muted))',
  				foreground: 'hsl(var(--muted-foreground))'
  			},
  			accent: {
  				DEFAULT: 'hsl(var(--accent))',
  				foreground: 'hsl(var(--accent-foreground))'
  			},
  			destructive: {
  				DEFAULT: 'hsl(var(--destructive))',
  				foreground: 'hsl(var(--destructive-foreground))'
  			},
  			border: 'hsl(var(--border))',
  			input: 'hsl(var(--input))',
  			ring: 'hsl(var(--ring))',
  			chart: {
  				'1': 'hsl(var(--chart-1))',
  				'2': 'hsl(var(--chart-2))',
  				'3': 'hsl(var(--chart-3))',
  				'4': 'hsl(var(--chart-4))',
  				'5': 'hsl(var(--chart-5))'
  			},
  			sidebar: {
  				DEFAULT: 'hsl(var(--sidebar-background))',
  				foreground: 'hsl(var(--sidebar-foreground))',
  				primary: 'hsl(var(--sidebar-primary))',
  				'primary-foreground': 'hsl(var(--sidebar-primary-foreground))',
  				accent: 'hsl(var(--sidebar-accent))',
  				'accent-foreground': 'hsl(var(--sidebar-accent-foreground))',
  				border: 'hsl(var(--sidebar-border))',
  				ring: 'hsl(var(--sidebar-ring))'
  			}
  		},
  		keyframes: {
  			'accordion-down': {
  				from: {
  					height: '0'
  				},
  				to: {
  					height: 'var(--radix-accordion-content-height)'
  				}
  			},
  			'accordion-up': {
  				from: {
  					height: 'var(--radix-accordion-content-height)'
  				},
  				to: {
  					height: '0'
  				}
  			}
  		},
  		animation: {
  			'accordion-down': 'accordion-down 0.2s ease-out',
  			'accordion-up': 'accordion-up 0.2s ease-out'
  		}
  	}
  },
  plugins: [require("tailwindcss-animate")],
}