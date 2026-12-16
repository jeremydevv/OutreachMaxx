export function controls(page) {
  const label = (name) => page.getByLabel(name, { exact: true })
  const combo = (name) => page.getByRole('combobox', { name, exact: true })
  const choose = async (name, value) => {
    await combo(name).click()
    await page.getByRole('option', { name: value, exact: typeof value === 'string' }).click()
  }
  return { combo, choose, label, press: (k) => page.keyboard.press(k) }
}
