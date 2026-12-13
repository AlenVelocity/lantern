function socialHead({ title, description, url, image, alt, site }) {
  const tags = {
    'og:type': 'website',
    'og:site_name': site,
    'og:title': title,
    'og:description': description,
    'og:url': url,
    'og:image': image,
    'og:image:type': 'image/jpeg',
    'og:image:width': '1200',
    'og:image:height': '630',
    'og:image:alt': alt,
    'twitter:card': 'summary_large_image',
    'twitter:title': title,
    'twitter:description': description,
    'twitter:image': image,
    'twitter:image:alt': alt,
  }
  const escape = (s) => s.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')
  return [
    `<title>${escape(title)}</title>`,
    `<meta name="description" content="${escape(description)}">`,
    `<link rel="canonical" href="${escape(url)}">`,
    ...Object.entries(tags).map(
      ([key, value]) =>
        `<meta ${key.startsWith('og:') ? 'property' : 'name'}="${key}" content="${escape(value)}">`,
    ),
  ].join('\n    ')
}

export function websiteHead(path, title, description) {
  return socialHead({
    title,
    description,
    url: 'https://lantern.lh3k.dev/' + path,
    site: 'Lantern',
    image: 'https://lantern.lh3k.dev/media/lantern.jpg',
    alt: 'Lantern over the wireframe and sunlit render of the gate at Akane Shrine.',
  })
}
