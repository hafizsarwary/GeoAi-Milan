// Drawing and geometry libraries, bundled into vendor/libs.js with:
//   npm i terra-draw@1.42.0 terra-draw-maplibre-gl-adapter@1.5.0 polygon-clipping@0.15.7 @mapbox/vector-tile@3.0.0 pbf@5.2.1 earcut@3.3.0 esbuild
//   npx esbuild pipeline/libs.js --bundle --minify --format=iife --global-name=Libs --outfile=vendor/libs.js
export {TerraDraw, TerraDrawPolygonMode, TerraDrawAngledRectangleMode, TerraDrawSelectMode, ValidateNotSelfIntersecting} from 'terra-draw';
export {TerraDrawMapLibreGLAdapter} from 'terra-draw-maplibre-gl-adapter';
export {default as clip} from 'polygon-clipping';
export {VectorTile} from '@mapbox/vector-tile';
export {PbfReader as Pbf} from 'pbf';
export {default as earcut} from 'earcut';

// The city worker, bundled as text:
//   npx esbuild pipeline/city-worker.js --bundle --minify --format=iife --outfile=city-worker.min.js
//   node -e "const f=require('fs');f.writeFileSync('vendor/city-worker.js','window.CITY_WORKER='+JSON.stringify(f.readFileSync('city-worker.min.js','utf8'))+';\n')"
