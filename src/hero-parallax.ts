export function enableHeroParallax(art: HTMLElement) {
  const motion = matchMedia('(min-width: 820px) and (hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)');
  let frame: number | undefined;

  function reset() {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    art.style.removeProperty('--pointer-x');
    art.style.removeProperty('--pointer-y');
  }

  art.addEventListener('pointermove', (event) => {
    if (!motion.matches || event.pointerType !== 'mouse') return;
    if (frame !== undefined) cancelAnimationFrame(frame);
    const { clientX, clientY } = event;
    frame = requestAnimationFrame(() => {
      frame = undefined;
      const bounds = art.getBoundingClientRect();
      if (!bounds.width || !bounds.height) return;
      art.style.setProperty('--pointer-x', String((clientX - bounds.left) / bounds.width - 0.5));
      art.style.setProperty('--pointer-y', String((clientY - bounds.top) / bounds.height - 0.5));
    });
  });
  art.addEventListener('pointerleave', reset);
  motion.addEventListener('change', reset);
}
