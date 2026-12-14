import { forwardRef, useEffect } from "react";
import {
  animate,
  motion,
  useMotionValue,
  useReducedMotion,
  useTransform,
} from "framer-motion";

export const ScrollReveal = forwardRef(function ScrollReveal(
  { as = "div", children, delay = 0, hoverLift = false, className = "", ...props },
  ref
) {
  const reduceMotion = useReducedMotion();
  const Element = motion[as];
  return (
    <Element
      {...props}
      ref={ref}
      className={className}
      initial={reduceMotion ? false : { opacity: 0, y: 18 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.14, margin: "0px 0px -28px 0px" }}
      transition={{
        duration: reduceMotion ? 0 : 0.5,
        delay: reduceMotion ? 0 : delay,
        ease: [0.22, 1, 0.36, 1],
      }}
      whileHover={hoverLift && !reduceMotion ? { y: -4 } : undefined}
    >
      {children}
    </Element>
  );
});

export function PageEntrance({ children, className = "" }) {
  const reduceMotion = useReducedMotion();
  return (
    <motion.div
      className={`page-entrance ${className}`.trim()}
      initial={reduceMotion ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: reduceMotion ? 0 : 0.42, ease: [0.22, 1, 0.36, 1] }}
    >
      {children}
    </motion.div>
  );
}

export function AnimatedNumber({ value }) {
  const reduceMotion = useReducedMotion();
  const count = useMotionValue(0);
  const rounded = useTransform(count, (current) => Math.round(current).toLocaleString());

  useEffect(() => {
    const controls = animate(count, value, {
      duration: reduceMotion ? 0 : 1.15,
      ease: "easeOut",
    });
    return () => controls.stop();
  }, [count, reduceMotion, value]);

  return <motion.span>{rounded}</motion.span>;
}
