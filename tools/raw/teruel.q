[out:json][timeout:90];
(
 way["highway"](40.3370,-1.1135,40.3490,-1.1010);
 way["building"](40.3370,-1.1135,40.3490,-1.1010);
 way["leisure"~"park|garden"](40.3370,-1.1135,40.3490,-1.1010);
 way["landuse"~"grass|forest"](40.3370,-1.1135,40.3490,-1.1010);
 way["railway"="rail"](40.3370,-1.1135,40.3490,-1.1010);
 nwr["amenity"~"^(restaurant|cafe|bar|fast_food|ice_cream|pub)$"](40.3370,-1.1135,40.3490,-1.1010);
 nwr["shop"~"bakery|pastry"](40.3370,-1.1135,40.3490,-1.1010);
 nwr["tourism"](40.3370,-1.1135,40.3490,-1.1010);
 nwr["historic"](40.3370,-1.1135,40.3490,-1.1010);
 nwr["man_made"="tower"](40.3370,-1.1135,40.3490,-1.1010);
);
out body geom;
