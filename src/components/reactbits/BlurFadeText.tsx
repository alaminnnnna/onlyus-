import React from 'react';
import { motion, useReducedMotion } from 'motion/react';

interface BlurFadeTextProps {
  children: React.ReactNode;
  className?: string;
  delay?: number;
  as?: 'h1' | 'h2' | 'p' | 'div' | 'span';
}

/**
 * ReactBits-inspired BlurText / FadeContent entrance for editorial headlines.
 */
export const BlurFadeText: React.FC<BlurFadeTextProps> = ({
  children,
  className = '',
  delay = 0,
  as = 'div',
}) => {
  const reducedMotion = Boolean(useReducedMotion());
  const Component = motion[as];

  if (reducedMotion) {
    const Tag = as;
    return <Tag className={className}>{children}</Tag>;
  }

  return (
    <Component
      initial={{ opacity: 0, y: 7, filter: 'blur(5px)' }}
      animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
      transition={{ duration: 0.32, delay, ease: [0.16, 1, 0.3, 1] }}
      className={className}
    >
      {children}
    </Component>
  );
};
