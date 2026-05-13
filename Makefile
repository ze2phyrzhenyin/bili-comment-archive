.PHONY: setup dev test build

setup:
	./scripts/bootstrap.sh

dev:
	./scripts/dev.sh

test:
	./scripts/test.sh

build:
	./scripts/build.sh
