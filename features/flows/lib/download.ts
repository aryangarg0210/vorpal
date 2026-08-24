/** Browser-only: turns a Server Action's export payload into a file download. */
export function downloadJsonFile(fileName: string, json: string) {
  const url = URL.createObjectURL(
    new Blob([json], { type: "application/json" })
  )

  const link = document.createElement("a")
  link.href = url
  link.download = fileName
  link.click()

  URL.revokeObjectURL(url)
}
