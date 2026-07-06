SETTINGS_FILE := settings/chrome-dev.json
BROWSERIFY := node_modules/.bin/browserify
MUSTACHE := node_modules/.bin/mustache

.PHONY: default
default: extension

.PHONY: clean
clean:
	rm -fR build

.PHONY: extension
extension: build
extension: build/background.bundle.js
extension: build/contentscript.bundle.js
extension: css
extension: images
extension: fonts
extension: build/manifest.json

.PHONY: extension-firefox
extension-firefox:
	$(MAKE) clean
	$(MAKE) extension SETTINGS_FILE=settings/ff-dev.json

.PHONY: extension-firefox-prod
extension-firefox-prod:
	$(MAKE) clean
	$(MAKE) extension SETTINGS_FILE=settings/ff-prod.json

build:
	mkdir build

build/manifest.json: src/manifest.json.mustache $(SETTINGS_FILE)
	$(MUSTACHE) $(SETTINGS_FILE) src/manifest.json.mustache > $@

src/shared/spotifyClientId.js: $(SETTINGS_FILE) src/shared/spotifyClientId.js.mustache
	$(MUSTACHE) $(SETTINGS_FILE) src/shared/spotifyClientId.js.mustache > $@

build/contentscript.bundle.js: src/shared/spotifyClientId.js
	$(BROWSERIFY) -t babelify -d src/contentscript/index.js > $@

build/background.bundle.js: $(SETTINGS_FILE) src/shared/spotifyClientId.js
ifeq ($(findstring ff,$(SETTINGS_FILE)),ff)
	cp src/background/installRules.firefox.js src/background/installRules.js
else
	cp src/background/installRules.chrome.js src/background/installRules.js
endif
	$(BROWSERIFY) -t babelify -d src/background/index.js > $@

.PHONY: css
css:
	@mkdir -p build/css
	cp -r node_modules/winjs/css build
	cp -r node_modules/jqueryui/jquery*css build/css

.PHONY: images
images:
	cp -r images build
	mkdir -p build/css/images
	cp node_modules/jqueryui/images/* build/css/images/.

fonts:
	@mkdir -p build/fonts
	cp -r node_modules/winjs/fonts build

.PHONY: test
test: extension-firefox
	cd build && ../node_modules/.bin/web-ext run --source-dir .

.PHONY: spotify-redirect-uri
spotify-redirect-uri:
	@echo "Add this Redirect URI in Spotify Developer Dashboard → your app → Settings:"
	@echo "  http://127.0.0.1:9876/callback"
	@echo ""
	@echo "Spotify requires the 127.0.0.1:PORT format (not mozoauth2 paths)."

.PHONY: lint-firefox
lint-firefox: extension-firefox
	cd build && ../node_modules/.bin/web-ext lint --source-dir .
