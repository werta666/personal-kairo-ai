import { useEffect, useRef } from 'react'
import { useAppStore } from '../../store/useAppStore'

interface DotCell {
  x: number
  y: number
  nx: number
  ny: number
  edgeWeight: number
}

// Draws a leaping Qilin (麒麟) silhouette onto an offscreen mask canvas and samples it into a halftone dot grid.
function buildQilinGrid(width: number, height: number): DotCell[] {
  const mask = document.createElement('canvas')
  mask.width = width
  mask.height = height
  const mctx = mask.getContext('2d')
  if (!mctx) return []

  // Design space: 1000 x 620 centered inside canvas
  const scale = Math.min(width / 980, height / 580) * 0.94
  const ox = (width - 1000 * scale) / 2
  const oy = (height - 620 * scale) / 2 + 12 * scale

  mctx.save()
  mctx.translate(ox, oy)
  mctx.scale(scale, scale)
  mctx.fillStyle = '#fff'

  // 1. Main striding Qilin body, neck, head, legs & sweeping tail
  mctx.beginPath()
  // Snout & dragon-like head (facing upper-right)
  mctx.moveTo(758, 178)
  mctx.quadraticCurveTo(796, 172, 814, 192) // upper snout
  mctx.quadraticCurveTo(806, 212, 778, 218) // mouth / jaw
  mctx.quadraticCurveTo(796, 232, 774, 244) // lower beard tuft
  mctx.quadraticCurveTo(748, 248, 728, 236)
  // Neck & proud chest
  mctx.bezierCurveTo(718, 276, 724, 316, 704, 354)
  // Raised front-right foreleg
  mctx.bezierCurveTo(742, 366, 782, 352, 808, 326)
  mctx.lineTo(822, 338)
  mctx.bezierCurveTo(792, 376, 746, 398, 694, 396)
  // Standing front-left foreleg
  mctx.bezierCurveTo(676, 434, 682, 474, 702, 512)
  mctx.lineTo(676, 520)
  mctx.bezierCurveTo(648, 478, 642, 432, 650, 392)
  // Belly arch
  mctx.bezierCurveTo(566, 404, 476, 398, 392, 376)
  // Rear-left kicking leg
  mctx.bezierCurveTo(366, 422, 334, 468, 290, 502)
  mctx.lineTo(270, 488)
  mctx.bezierCurveTo(308, 448, 332, 404, 344, 362)
  // Rear-right trailing leg
  mctx.bezierCurveTo(306, 394, 254, 422, 198, 438)
  mctx.lineTo(188, 416)
  mctx.bezierCurveTo(246, 394, 296, 360, 328, 322)
  // Sweeping S-curve Qilin tail with flame curl
  mctx.bezierCurveTo(260, 314, 198, 286, 154, 238)
  mctx.bezierCurveTo(126, 208, 134, 168, 174, 162)
  mctx.bezierCurveTo(202, 158, 214, 184, 192, 202)
  mctx.bezierCurveTo(176, 214, 192, 240, 224, 252)
  mctx.bezierCurveTo(268, 268, 316, 266, 356, 252)
  // Sweeping arched back & mane ridge
  mctx.bezierCurveTo(446, 214, 558, 206, 652, 230)
  // Flame mane tufts along neck
  mctx.bezierCurveTo(646, 196, 668, 162, 698, 148)
  mctx.bezierCurveTo(724, 146, 744, 160, 758, 178)
  mctx.closePath()
  mctx.fill()

  // 2. Twin branched antlers (麒麟双角) sweeping back
  mctx.lineCap = 'round'
  mctx.lineJoin = 'round'
  mctx.strokeStyle = '#fff'
  mctx.lineWidth = 14
  mctx.beginPath()
  mctx.moveTo(714, 162)
  mctx.bezierCurveTo(682, 108, 628, 76, 566, 64)
  mctx.moveTo(662, 108)
  mctx.quadraticCurveTo(648, 76, 624, 54)
  mctx.moveTo(732, 166)
  mctx.bezierCurveTo(712, 118, 672, 92, 622, 82)
  mctx.stroke()

  // 3. Flame wisps at shoulders & haunches for mythic silhouette
  mctx.lineWidth = 12
  mctx.beginPath()
  mctx.moveTo(656, 244)
  mctx.quadraticCurveTo(604, 200, 562, 214)
  mctx.moveTo(354, 268)
  mctx.quadraticCurveTo(304, 224, 262, 238)
  mctx.stroke()

  // 4. Auspicious cloud wisps under hooves (祥云)
  mctx.beginPath()
  mctx.ellipse(240, 512, 72, 14, -0.08, 0, Math.PI * 2)
  mctx.ellipse(696, 532, 64, 12, 0.04, 0, Math.PI * 2)
  mctx.fill()
  mctx.restore()

  const img = mctx.getImageData(0, 0, width, height).data
  const step = 8
  const dots: DotCell[] = []
  for (let y = Math.floor(step / 2); y < height; y += step) {
    for (let x = Math.floor(step / 2); x < width; x += step) {
      const a = img[(y * width + x) * 4 + 3]
      if (a < 64) continue
      const nx = x / width
      const ny = y / height
      // Smooth radial/vertical fade so the Qilin melts gently into background near edges
      const dx = (nx - 0.5) * 1.9
      const dy = (ny - 0.48) * 1.95
      const radial = Math.max(0, 1 - Math.pow(dx * dx + dy * dy, 0.85) * 0.65)
      dots.push({ x, y, nx, ny, edgeWeight: (a / 255) * radial })
    }
  }
  return dots
}

export function QilinDotBackdrop() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const theme = useAppStore((s) => s.theme)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let dots: DotCell[] = []
    let w = 0
    let h = 0
    let raf = 0

    const resize = () => {
      const rect = canvas.parentElement?.getBoundingClientRect()
      if (!rect || rect.width < 20 || rect.height < 20) return
      w = Math.floor(rect.width)
      h = Math.floor(rect.height)
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = w * dpr
      canvas.height = h * dpr
      canvas.style.width = `${w}px`
      canvas.style.height = `${h}px`
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      dots = buildQilinGrid(w, h)
    }

    resize()
    const ro = new ResizeObserver(resize)
    if (canvas.parentElement) ro.observe(canvas.parentElement)

    const isDark = () => {
      if (theme === 'dark') return true
      if (theme === 'light') return false
      return document.documentElement.classList.contains('dark')
    }

    const start = performance.now()
    const render = (now: number) => {
      const t = (now - start) / 1000
      ctx.clearRect(0, 0, w, h)
      const dark = isDark()
      const baseMax = dark ? 0.22 : 0.13

      for (let i = 0; i < dots.length; i++) {
        const d = dots[i]
        // Flowing gradient wave sweeping from tail to antlers + gentle shimmer
        const wave = 0.5 + 0.5 * Math.sin(d.nx * 5.2 - t * 1.15 + d.ny * 2.4)
        const shimmer = 0.5 + 0.5 * Math.cos(d.nx * 11 - d.ny * 9 + t * 0.8)
        const alpha = d.edgeWeight * baseMax * (0.28 + 0.52 * wave + 0.2 * shimmer)
        if (alpha < 0.012) continue

        // Color gradient across body: cool slate -> indigo/cyan highlight on wave crest
        if (dark) {
          const r = Math.round(135 + wave * 35)
          const g = Math.round(150 + wave * 42)
          const b = Math.round(180 + wave * 68)
          ctx.fillStyle = `rgba(${r},${g},${b},${alpha.toFixed(3)})`
        } else {
          const r = Math.round(45 + wave * 20)
          const g = Math.round(85 + wave * 30)
          const b = Math.round(165 + wave * 60)
          ctx.fillStyle = `rgba(${r},${g},${b},${alpha.toFixed(3)})`
        }
        const sz = 3.2 + wave * 1.2
        ctx.fillRect(d.x - sz / 2, d.y - sz / 2, sz, sz)
      }

      raf = requestAnimationFrame(render)
    }

    raf = requestAnimationFrame(render)
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
    }
  }, [theme])

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-0"
    />
  )
}
