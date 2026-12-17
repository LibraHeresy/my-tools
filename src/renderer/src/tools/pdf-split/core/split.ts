import { PDFDocument } from 'pdf-lib'
import type { SplitOutput } from '@shared/types'

export type OutputMode = 'merge' | 'single'

export function stripPdfExt(fileName: string): string {
  return fileName.replace(/\.pdf$/i, '') || 'document'
}

export async function loadPdf(bytes: Uint8Array): Promise<PDFDocument> {
  return PDFDocument.load(bytes, { updateMetadata: false })
}

/** 用给定的 0-based 页索引生成一个新 PDF，保留矢量与文字 */
async function buildPdf(src: PDFDocument, indices: number[], name: string): Promise<SplitOutput> {
  const out = await PDFDocument.create()
  if (indices.length > 0) {
    const pages = await out.copyPages(src, indices)
    for (const page of pages) out.addPage(page)
  }
  // 拆分文件优先保存速度：不再压缩对象流/重算表单外观，输出文件仍完整可用
  const data = await out.save({ useObjectStreams: false, updateFieldAppearances: false })
  return { name, data, pages: indices.map((i) => i + 1) }
}

/** 奇偶拆分：奇数页一个 PDF，偶数页一个 PDF */
export async function splitOddEven(src: PDFDocument, fileName: string): Promise<SplitOutput[]> {
  const total = src.getPageCount()
  const odd: number[] = []
  const even: number[] = []
  for (let i = 0; i < total; i += 1) {
    if (i % 2 === 0) odd.push(i)
    else even.push(i)
  }
  const base = stripPdfExt(fileName)
  const outputs: SplitOutput[] = []
  if (odd.length > 0) outputs.push(await buildPdf(src, odd, `${base}-奇数页.pdf`))
  if (even.length > 0) outputs.push(await buildPdf(src, even, `${base}-偶数页.pdf`))
  return outputs
}

/** 按页数对半拆分：前半（页数为奇数时多一页）与后半 */
export async function splitHalfByPageCount(src: PDFDocument, fileName: string): Promise<SplitOutput[]> {
  const total = src.getPageCount()
  if (total < 2) throw new Error('至少需要 2 页才能按页数拆分')
  const firstCount = Math.ceil(total / 2)
  const first = Array.from({ length: firstCount }, (_, i) => i)
  const second = Array.from({ length: total - firstCount }, (_, i) => i + firstCount)
  const base = stripPdfExt(fileName)
  const outputs: SplitOutput[] = [await buildPdf(src, first, `${base}-前半.pdf`)]
  if (second.length > 0) outputs.push(await buildPdf(src, second, `${base}-后半.pdf`))
  return outputs
}

/** 选择若干页拆分：可合并为一个 PDF，或每页单独一个文件 */
export async function splitSelectedPages(
  src: PDFDocument,
  fileName: string,
  selectedPages: number[],
  mode: OutputMode
): Promise<SplitOutput[]> {
  if (selectedPages.length === 0) throw new Error('请先选择要拆分的页面')
  const target = [...new Set(selectedPages)].sort((a, b) => a - b)
  const base = stripPdfExt(fileName)
  if (mode === 'merge') {
    return [await buildPdf(src, target.map((p) => p - 1), `${base}-已选页.pdf`)]
  }
  const outputs: SplitOutput[] = []
  for (const page of target) {
    outputs.push(await buildPdf(src, [page - 1], `${base}-第${page}页.pdf`))
  }
  return outputs
}

/**
 * 范围拆分：ranges 为若干 1-based 页码数组。
 * merge 模式下合并为一个 PDF（重复页码只保留一次）；
 * single 模式下每个范围生成一个 PDF。
 */
export async function splitByRanges(
  src: PDFDocument,
  fileName: string,
  ranges: number[][],
  mode: OutputMode
): Promise<SplitOutput[]> {
  if (ranges.length === 0) throw new Error('请输入页码范围')
  const base = stripPdfExt(fileName)
  if (mode === 'merge') {
    const seen = new Set<number>()
    const indices: number[] = []
    for (const range of ranges) {
      for (const page of range) {
        if (seen.has(page)) continue
        seen.add(page)
        indices.push(page - 1)
      }
    }
    return [await buildPdf(src, indices, `${base}-范围合并.pdf`)]
  }
  const outputs: SplitOutput[] = []
  for (const range of ranges) {
    const label = range.length === 1 ? `${range[0]}` : `${range[0]}-${range[range.length - 1]}`
    outputs.push(await buildPdf(src, range.map((p) => p - 1), `${base}-${label}.pdf`))
  }
  return outputs
}
