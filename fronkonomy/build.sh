cd "$(dirname "$0")/.." || exit 1
make() { node builders/node_modules/assemblyscript/bin/asc.js "$1/main.ts" -o "$2" --runtime stub -O3 --noAssert --use abort=builders/lib/fronk/whoops && ls -l "$2"; }
# fronkonomy.wasm is the newest version, for new chains and for the founder to update app no. 1 with.
# fronkonomy.br is NOT made here: it's the one the first chain's games moved into at block 5,200 (the source is in 0.16.0),
# and every node has to have exactly that one, whatever comes after it.
make fronkonomy fronkonomy/fronkonomy.wasm
# The same for the demo, where a day on the ranch takes sixty blocks, twelve minutes
rm -rf hurry-tmp && mkdir hurry-tmp && cp fronkonomy/*.ts hurry-tmp/ && sed -i 's/const DAY = 1108, LIFE/const DAY = 60, LIFE/; s/PET_WAIT = 185/PET_WAIT = 10/; s/EVERY = 140/EVERY = 20/' hurry-tmp/ranch.ts && sed -i 's/const A_DAY = 1440/const A_DAY = 12/; s/FIRST_BAG = 1500, LEAST_BAG = 200/FIRST_BAG = 20, LEAST_BAG = 10/' hurry-tmp/trips.ts && make hurry-tmp fronkonomy/demo.wasm; rm -rf hurry-tmp
