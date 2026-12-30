// Only report public layout dimensions to the page that embedded this demo.
export function observeDemoSize() {
  if (window.parent === window || new URLSearchParams(location.search).get('embed') !== 'portfolio') return
  document.documentElement.dataset.demoEmbed = 'portfolio'
  const root = document.getElementById('root')!
  let queued = false
  function report() {
    if (queued) return
    queued = true
    requestAnimationFrame(() => {
      queued = false
      const main = root.querySelector('main')
      if (!main) return
      const height = Math.ceil(main.getBoundingClientRect().bottom + window.scrollY)
      window.parent.postMessage({ type: 'homefinance:size', width: innerWidth, height,
        home: !location.hash || location.hash === '#/' }, '*')
    })
  }
  const sizes = new ResizeObserver(report)
  sizes.observe(root)
  const mount = new MutationObserver(() => {
    const main = root.querySelector('main')
    if (main) {
      sizes.observe(main)
      mount.disconnect()
    }
  })
  mount.observe(root, { childList: true, subtree: true })
  window.addEventListener('resize', report)
  window.addEventListener('hashchange', report)
}
