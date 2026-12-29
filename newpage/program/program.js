// Fills in the next start dates on the program page. The page reads fine without it.
import { upcomingStarts, startDate, startTime, startLabel } from '/newpage/start-dates.js'

const starts = upcomingStarts(3)
for (const el of document.querySelectorAll('[data-next-start]')) el.textContent = `The next start is ${startLabel(starts[0])}.`

const list = document.getElementById('starts')
list.replaceChildren(...starts.map((t, i) => {
  const li = document.createElement('li')
  const b = document.createElement('b')
  b.textContent = startDate(t)
  li.append(b, `, ${startTime(t)}${i === 0 ? ' (next start)' : ''}`)
  return li
}))
list.hidden = false
