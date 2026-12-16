import type { BubbleTemplate } from './types'

const DB_NAME = 'my-tools-comic'
const DB_VERSION = 1
const META_STORE = 'bubbleTemplates'
const BLOB_STORE = 'bubbleTemplateBlobs'

interface TemplateBlobRecord {
  id: string
  blob: Blob
}

let dbPromise: Promise<IDBDatabase> | null = null

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('当前环境不支持 IndexedDB，无法保存自定义模板'))
      return
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE, { keyPath: 'id' })
      }
      if (!db.objectStoreNames.contains(BLOB_STORE)) {
        db.createObjectStore(BLOB_STORE, { keyPath: 'id' })
      }
    }
    request.onsuccess = () => {
      const db = request.result
      db.onversionchange = () => {
        db.close()
        dbPromise = null
      }
      resolve(db)
    }
    request.onerror = () => reject(request.error ?? new Error('打开模板数据库失败'))
    request.onblocked = () => reject(new Error('模板数据库被其他窗口占用，请关闭后重试'))
  }).catch((error) => {
    dbPromise = null
    throw error
  })
  return dbPromise
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('读取模板数据失败'))
  })
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error ?? new Error('保存模板数据失败'))
    transaction.onabort = () => reject(transaction.error ?? new Error('保存模板数据被中断'))
  })
}

export async function loadAllTemplates(): Promise<BubbleTemplate[]> {
  const db = await openDb()
  const transaction = db.transaction(META_STORE, 'readonly')
  const records = await requestToPromise(transaction.objectStore(META_STORE).getAll())
  return (records as BubbleTemplate[])
    .map((template) => JSON.parse(JSON.stringify(template)) as BubbleTemplate)
    .sort((a, b) => a.createdAt - b.createdAt)
}

export async function loadTemplateBlob(id: string): Promise<Blob | null> {
  const db = await openDb()
  const transaction = db.transaction(BLOB_STORE, 'readonly')
  const record = await requestToPromise(transaction.objectStore(BLOB_STORE).get(id))
  if (!record) return null
  return (record as TemplateBlobRecord).blob ?? null
}

export async function saveBubbleTemplate(template: BubbleTemplate, blob: Blob): Promise<void> {
  const db = await openDb()
  const plain = JSON.parse(JSON.stringify(template)) as BubbleTemplate
  const transaction = db.transaction([META_STORE, BLOB_STORE], 'readwrite')
  transaction.objectStore(META_STORE).put(plain)
  transaction.objectStore(BLOB_STORE).put({ id: plain.id, blob } satisfies TemplateBlobRecord)
  await transactionDone(transaction)
}

export async function deleteBubbleTemplate(id: string): Promise<void> {
  const db = await openDb()
  const transaction = db.transaction([META_STORE, BLOB_STORE], 'readwrite')
  transaction.objectStore(META_STORE).delete(id)
  transaction.objectStore(BLOB_STORE).delete(id)
  await transactionDone(transaction)
}
