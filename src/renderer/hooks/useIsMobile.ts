import { useEffect, useState } from 'react'

/**
 * 与 Tailwind `md` 对齐：逻辑宽 < 768 → 手机壳。
 * 依据视口宽高自动判断，监听 resize / 旋转，无需手选模式。
 */
export const MOBILE_MAX_WIDTH = 767
export const MOBILE_MQ = `(max-width: ${MOBILE_MAX_WIDTH}px)`

export type ViewportSize = {
  /** CSS 逻辑像素宽（与布局一致，不是物理 4K 像素） */
  width: number
  /** CSS 逻辑像素高 */
  height: number
  /** 宽 < 768 → 手机布局 */
  isMobile: boolean
  /** 竖屏：高 ≥ 宽 */
  isPortrait: boolean
}

function readViewport(): ViewportSize {
  if (typeof window === 'undefined') {
    return { width: 1280, height: 800, isMobile: false, isPortrait: false }
  }
  // visualViewport：移动端地址栏伸缩时更接近真实可视区
  const vv = window.visualViewport
  const width = Math.round(vv?.width ?? window.innerWidth)
  const height = Math.round(vv?.height ?? window.innerHeight)
  return {
    width,
    height,
    isMobile: width <= MOBILE_MAX_WIDTH,
    isPortrait: height >= width
  }
}

/** 同步到 :root，供 CSS 用 var(--app-vw) / var(--app-vh) */
function applyCssVars(v: ViewportSize): void {
  const root = document.documentElement
  root.style.setProperty('--app-vw', `${v.width}px`)
  root.style.setProperty('--app-vh', `${v.height}px`)
  root.dataset.layout = v.isMobile ? 'mobile' : 'desktop'
  root.dataset.orientation = v.isPortrait ? 'portrait' : 'landscape'
}

export function useViewport(): ViewportSize {
  const [vp, setVp] = useState<ViewportSize>(() => readViewport())

  useEffect(() => {
    let raf = 0
    const publish = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => {
        const next = readViewport()
        applyCssVars(next)
        setVp((prev) =>
          prev.width === next.width &&
          prev.height === next.height &&
          prev.isMobile === next.isMobile &&
          prev.isPortrait === next.isPortrait
            ? prev
            : next
        )
      })
    }

    publish()

    const mq = window.matchMedia(MOBILE_MQ)
    mq.addEventListener('change', publish)
    window.addEventListener('resize', publish)
    window.addEventListener('orientationchange', publish)
    window.visualViewport?.addEventListener('resize', publish)
    window.visualViewport?.addEventListener('scroll', publish)

    return () => {
      cancelAnimationFrame(raf)
      mq.removeEventListener('change', publish)
      window.removeEventListener('resize', publish)
      window.removeEventListener('orientationchange', publish)
      window.visualViewport?.removeEventListener('resize', publish)
      window.visualViewport?.removeEventListener('scroll', publish)
    }
  }, [])

  return vp
}

/** 仅布尔：是否手机壳（自动跟视口宽） */
export function useIsMobile(): boolean {
  return useViewport().isMobile
}