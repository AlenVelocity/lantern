const $ = (s) => document.querySelector(s)
const scenes = [...document.querySelectorAll('.scenes button')]
const reels = [...document.querySelectorAll('.footage video')]
const film = $('#cinema')
const movie = film.querySelector('video')
const motion = $('#motion')
const reduce = matchMedia('(prefers-reduced-motion: reduce)')
let paused = reduce.matches || navigator.connection?.saveData
let visible = true
let active = 0

for (const reel of reels) {
  reel.addEventListener('playing', () => reel.classList.add('playing'))
  reel.addEventListener('pause', () => reel.classList.remove('playing'))
}

function labelMotion() {
  motion.title = paused ? 'Play background' : 'Pause background'
  motion.setAttribute('aria-label', motion.title)
  motion.querySelector('use').setAttribute('href', paused ? '#play' : '#pause')
}
function sync() {
  const reel = reels[active]
  for (const v of reels) {
    if (v !== reel || paused || !visible || film.open || document.hidden) {
      v.pause()
      continue
    }
    if (!v.src) v.src = v.dataset.src
    v.play().catch((e) => {
      if (e.name !== 'AbortError' && reel === reels[active]) {
        paused = true
        labelMotion()
      }
    })
  }
  labelMotion()
}
function choose(index) {
  active = index
  const current = scenes[active]
  const link = $('#launch')
  link.href = 'https://3d.lh3k.dev/?map=' + current.dataset.map
  link.setAttribute('aria-label', 'Play ' + current.lastChild.textContent.trim())
  reels.forEach((v, i) => {
    const still = v.previousElementSibling
    if (i === active && !still.srcset) still.srcset = still.dataset.srcset
    v.parentElement.classList.toggle('current', i === active)
    scenes[i].setAttribute('aria-pressed', String(i === active))
  })
  sync()
}
scenes.forEach((button, i) => button.addEventListener('click', () => choose(i)))
reduce.addEventListener('change', () => {
  paused = reduce.matches
  sync()
})
motion.onclick = () => {
  paused = !paused
  sync()
}
new IntersectionObserver(([item]) => {
  visible = item.isIntersecting
  sync()
}).observe($('.hero'))
document.addEventListener('visibilitychange', sync)
$('#watch').onclick = () => {
  film.showModal()
  sync()
  movie.currentTime = 0
  movie.play().catch(() => {})
}
$('#close').onclick = () => film.close()
film.onclick = (e) => {
  if (e.target === film) film.close()
}
film.onclose = () => {
  movie.pause()
  sync()
}
const split = $('#split')
const compare = () => {
  $('.inspect').style.setProperty('--cut', split.value + '%')
  split.setAttribute('aria-valuetext', split.value + ' percent wireframe')
}
split.addEventListener('input', compare)
compare()
$('#copy-btn').onclick = async () => {
  const status = $('#copied')
  try {
    await navigator.clipboard.writeText($('#snippet').textContent)
    status.textContent = 'Copied'
  } catch {
    const range = document.createRange()
    range.selectNodeContents($('#snippet'))
    const selection = getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
    status.textContent = 'Select Copy'
  }
  setTimeout(() => {
    status.textContent = ''
  }, 2100)
}
sync()
