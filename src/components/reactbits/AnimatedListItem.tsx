import React from 'react';
import { motion, useReducedMotion } from 'motion/react';

interface AnimatedListItemProps {
  children: React.ReactNode;
  index?: number;
  className?: string;
}

/**
 * ReactBits-inspired staggered list item with zero-latency visibility and spring settle.
 */
export const AnimatedListItem: React.FC<AnimatedListItemProps> = ({
  children,
  index = 0,
  className = '',
}) => {
  const reducedMotion = Boolean(useReducedMotion());

  if (reducedMotion) {
    return <div className={className}>{children}</div>;
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{
        duration: 0.24,
        delay: Math.min(index * 0.04, 0.24),
        ease: [0.16, 1, 0.3, 1],
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
};
