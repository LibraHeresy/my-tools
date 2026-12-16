export interface ParsedRanges {
  /** 每个元素是一个范围展开后的 1-based 页码数组 */
  ranges: number[][]
  error: string | null
}

/**
 * 解析形如 "1-3, 5, 8-10" 的页码范围。
 * 支持中文逗号、、；；全角空格，以及 – — ~ ～ 作为范围连接符。
 */
export function parseRanges(input: string, pageCount: number): ParsedRanges {
  const normalized = input
    .replace(/[，、；;]/g, ',')
    .replace(/[–—~～]/g, '-')
    .trim()

  if (!normalized) {
    return { ranges: [], error: '请输入页码范围，例如 1-3, 5, 8-10' }
  }

  const tokens = normalized.split(/[\s,]+/).filter(Boolean)
  const ranges: number[][] = []

  for (const token of tokens) {
    const match = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(token)
    if (!match) {
      return { ranges: [], error: `无法识别的页码片段：${token}` }
    }
    const start = Number(match[1])
    const end = match[2] ? Number(match[2]) : start
    if (!Number.isInteger(start) || !Number.isInteger(end)) {
      return { ranges: [], error: `页码必须是整数：${token}` }
    }
    if (start < 1 || end < 1) {
      return { ranges: [], error: `页码必须从 1 开始：${token}` }
    }
    if (start > pageCount || end > pageCount) {
      return { ranges: [], error: `超出文档页数（共 ${pageCount} 页）：${token}` }
    }
    if (start > end) {
      return { ranges: [], error: `范围起始页不能大于结束页：${token}` }
    }
    const pages: number[] = []
    for (let p = start; p <= end; p += 1) pages.push(p)
    ranges.push(pages)
  }

  return { ranges, error: null }
}

/** 把页码范围数组格式化为 "1-3, 5" 便于展示 */
export function formatRanges(ranges: number[][]): string {
  return ranges
    .map((pages) => {
      if (pages.length === 0) return ''
      if (pages.length === 1) return String(pages[0])
      const contiguous = pages.every((p, i) => i === 0 || p === pages[i - 1] + 1)
      return contiguous ? `${pages[0]}-${pages[pages.length - 1]}` : pages.join(', ')
    })
    .filter(Boolean)
    .join(', ')
}
