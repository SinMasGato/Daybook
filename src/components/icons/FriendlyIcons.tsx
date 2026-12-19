interface IconProps {
  className?: string;
}

/**
 * Perrito tierno con orejitas caídas y sonrisa suave.
 */
export function PuppyIcon({ className = 'h-6 w-6' }: IconProps) {
  return (
    <svg
      viewBox="0 0 48 48"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* Orejitas caídas */}
      <ellipse cx="10.5" cy="23" rx="6" ry="10.5" transform="rotate(14 10.5 23)" fill="#A67C52" />
      <ellipse cx="37.5" cy="23" rx="6" ry="10.5" transform="rotate(-14 37.5 23)" fill="#A67C52" />
      {/* Carita */}
      <circle cx="24" cy="25" r="15" fill="#E8C9A4" stroke="#7F5539" strokeWidth="2.2" />
      {/* Ojitos */}
      <circle cx="18.5" cy="22.5" r="2.1" fill="#3E2723" />
      <circle cx="29.5" cy="22.5" r="2.1" fill="#3E2723" />
      <circle cx="19.1" cy="21.9" r="0.7" fill="#FFFFFF" />
      <circle cx="30.1" cy="21.9" r="0.7" fill="#FFFFFF" />
      {/* Mofletes suaves */}
      <ellipse cx="15" cy="27.5" rx="2.6" ry="1.6" fill="#F4A6A6" opacity="0.7" />
      <ellipse cx="33" cy="27.5" rx="2.6" ry="1.6" fill="#F4A6A6" opacity="0.7" />
      {/* Naricita */}
      <ellipse cx="24" cy="27" rx="3" ry="2.2" fill="#4E342E" />
      {/* Sonrisa */}
      <path
        d="M20.2 31C21.3 32.8 22.8 33.4 24 32.2C25.2 33.4 26.7 32.8 27.8 31"
        stroke="#4E342E"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Cuchillo de cocina divertido y amigable para identificar turnos de trabajo.
 */
export function ChefKnifeIcon({ className = 'h-5 w-5' }: IconProps) {
  return (
    <svg
      viewBox="0 0 48 48"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* Hoja redondeada */}
      <path
        d="M9 31L26.5 11.5C30.5 7 37.5 7.5 39.5 12.5C40.5 15 39.5 18.5 36.5 21.5L21 35L9 31Z"
        fill="#E2E8F0"
        stroke="#475569"
        strokeWidth="2.4"
        strokeLinejoin="round"
      />
      {/* Brillo */}
      <path
        d="M28 14.5C31 12 34.5 12 35.5 14"
        stroke="#FFFFFF"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      {/* Mango cálido */}
      <path
        d="M11 29L19 37L12.5 42C10.5 43.5 7.5 42.5 6.5 40.2C5.7 38.4 6.2 36.2 7.8 34.8L11 29Z"
        fill="#2D6A4F"
        stroke="#1B4332"
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
      <circle cx="11.5" cy="37.2" r="1.4" fill="#D8F3DC" />
    </svg>
  );
}

/**
 * Guante de boxeo simpático y redondeado para clases/turnos de boxeo.
 */
export function BoxingGloveIcon({ className = 'h-5 w-5' }: IconProps) {
  return (
    <svg
      viewBox="0 0 48 48"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* Cuerpo del guante */}
      <path
        d="M14 26C12 19 15 10 24.5 10C33.5 10 38 15.5 37.5 24C37 30 33 34 27 34.5H18.5C15.5 34.5 14.5 31 14 26Z"
        fill="#E07A5F"
        stroke="#9A3412"
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
      {/* Pulgar redondeado */}
      <ellipse
        cx="13.5"
        cy="24.5"
        rx="5"
        ry="6.5"
        transform="rotate(-18 13.5 24.5)"
        fill="#E07A5F"
        stroke="#9A3412"
        strokeWidth="2.2"
      />
      {/* Brillo simpático */}
      <path
        d="M22 15C25.5 13.5 29.5 14.5 31.5 17"
        stroke="#FDE8E2"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      {/* Muñequera */}
      <rect
        x="16.5"
        y="33.5"
        width="16"
        height="7.5"
        rx="3.2"
        fill="#F4F1EA"
        stroke="#78716C"
        strokeWidth="2.2"
      />
    </svg>
  );
}
