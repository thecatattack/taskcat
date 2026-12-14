import React from 'react';

interface TaskCatLogoProps {
  className?: string;
}

export const TaskCatLogo: React.FC<TaskCatLogoProps> = ({ className = 'w-7 h-7' }) => (
  <svg
    viewBox="0 0 64 64"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <rect x="2" y="2" width="60" height="60" rx="14" fill="#0B0B0D" stroke="#27272F" strokeWidth="2" />
    <path
      d="M15 11L26 19H38L49 11L52 24V43C52 47.97 47.97 52 43 52H21C16.03 52 12 47.97 12 43V24L15 11Z"
      fill="#DC2626"
    />
    <path
      d="M21 31.5L27.5 38L42 23.5"
      stroke="#FFFFFF"
      strokeWidth="4.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <rect x="21" y="43" width="22" height="3.5" rx="1.75" fill="#FFFFFF" fillOpacity="0.92" />
  </svg>
);
