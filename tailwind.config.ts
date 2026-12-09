import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        hoas: {
          navy: "#0B1B3D",
          navyHover: "#163168",
          navyDeep: "#08142E",
          whatsapp: "#25D366",
          whatsappHover: "#20BD5A",
          surface: "#F8FAFC",
          border: "#E2E8F0",
          ink: "#0F172A",
          muted: "#64748B",
        },
      },
    },
  },
  plugins: [],
};
export default config;


