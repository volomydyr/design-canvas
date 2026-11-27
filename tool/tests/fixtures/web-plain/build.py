# Builds the served site in public/ from src/app.html: the page, its stylesheet and its script, each in its own file.
import os, re
source = open('src/app.html', encoding='utf-8').read()
style, script = re.search(r'<style>(.*?)</style>', source, re.S), re.search(r'<script>(.*?)</script>', source, re.S)
page = source.replace(style.group(0), '<link rel="stylesheet" href="app.css">').replace(script.group(0), '<script src="app.js"></script>')
os.makedirs('public', exist_ok=True)
for name, text in (('index.html', page), ('app.css', style.group(1).strip() + '\n'), ('app.js', script.group(1).strip() + '\n')):
    open(os.path.join('public', name), 'w', encoding='utf-8').write(text)
print('built public/index.html, public/app.css and public/app.js')
