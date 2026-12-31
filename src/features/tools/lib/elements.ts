// The chemical elements. The figures are from PubChem's periodic table, the
// masses are the standard atomic weights of IUPAC, or the mass number of the
// isotope that lasts longest.

export const ELEMENT_KINDS = [
  "alkali",
  "alkalineEarth",
  "transition",
  "postTransition",
  "metalloid",
  "nonmetal",
  "halogen",
  "nobleGas",
  "lanthanide",
  "actinide",
] as const;
export type ElementKind = (typeof ELEMENT_KINDS)[number];

/**
 * Symbol, names in English and German, kind, mass, state at room temperature,
 * where it melts and boils in kelvins, density in grams per cubic centimeter,
 * electronegativity, electrons, oxidation states and when it was discovered.
 * "-" is unknown, or known since ancient times.
 */
const TABLE = `
H | Hydrogen | Wasserstoff | nonmetal | 1.008 | gas | 13.81 | 20.28 | 0.00008988 | 2.2 | 1s1 | 1 -1 | 1766
He | Helium | Helium | nobleGas | 4.0026 | gas | 0.95 | 4.22 | 0.0001785 | - | 1s2 | 0 | 1868
Li | Lithium | Lithium | alkali | 6.94 | solid | 453.65 | 1615 | 0.534 | 0.98 | [He] 2s1 | 1 | 1817
Be | Beryllium | Beryllium | alkalineEarth | 9.0122 | solid | 1560 | 2744 | 1.85 | 1.57 | [He] 2s2 | 2 | 1798
B | Boron | Bor | metalloid | 10.81 | solid | 2348 | 4273 | 2.37 | 2.04 | [He] 2s2 2p1 | 3 | 1808
C | Carbon | Kohlenstoff | nonmetal | 12.011 | solid | - | 4098 | 2.267 | 2.55 | [He] 2s2 2p2 | 4 2 -4 | -
N | Nitrogen | Stickstoff | nonmetal | 14.007 | gas | 63.15 | 77.36 | 0.0012506 | 3.04 | [He] 2s2 2p3 | 5 4 3 2 1 -1 -2 -3 | 1772
O | Oxygen | Sauerstoff | nonmetal | 15.999 | gas | 54.36 | 90.2 | 0.001429 | 3.44 | [He] 2s2 2p4 | -2 | 1774
F | Fluorine | Fluor | halogen | 18.998 | gas | 53.53 | 85.03 | 0.001696 | 3.98 | [He] 2s2 2p5 | -1 | 1886
Ne | Neon | Neon | nobleGas | 20.180 | gas | 24.56 | 27.07 | 0.0008999 | - | [He] 2s2 2p6 | 0 | 1898
Na | Sodium | Natrium | alkali | 22.990 | solid | 370.95 | 1156 | 0.97 | 0.93 | [Ne] 3s1 | 1 | 1807
Mg | Magnesium | Magnesium | alkalineEarth | 24.305 | solid | 923 | 1363 | 1.74 | 1.31 | [Ne] 3s2 | 2 | 1808
Al | Aluminum | Aluminium | postTransition | 26.982 | solid | 933.437 | 2792 | 2.7 | 1.61 | [Ne] 3s2 3p1 | 3 | 1825
Si | Silicon | Silicium | metalloid | 28.085 | solid | 1687 | 3538 | 2.3296 | 1.9 | [Ne] 3s2 3p2 | 4 2 -4 | 1824
P | Phosphorus | Phosphor | nonmetal | 30.974 | solid | 317.3 | 553.65 | 1.82 | 2.19 | [Ne] 3s2 3p3 | 5 3 -3 | 1669
S | Sulfur | Schwefel | nonmetal | 32.06 | solid | 388.36 | 717.75 | 2.067 | 2.58 | [Ne] 3s2 3p4 | 6 4 -2 | -
Cl | Chlorine | Chlor | halogen | 35.45 | gas | 171.65 | 239.11 | 0.003214 | 3.16 | [Ne] 3s2 3p5 | 7 5 1 -1 | 1774
Ar | Argon | Argon | nobleGas | 39.95 | gas | 83.8 | 87.3 | 0.0017837 | - | [Ne] 3s2 3p6 | 0 | 1894
K | Potassium | Kalium | alkali | 39.098 | solid | 336.53 | 1032 | 0.89 | 0.82 | [Ar] 4s1 | 1 | 1807
Ca | Calcium | Calcium | alkalineEarth | 40.078 | solid | 1115 | 1757 | 1.54 | 1 | [Ar] 4s2 | 2 | 1808
Sc | Scandium | Scandium | transition | 44.956 | solid | 1814 | 3109 | 2.99 | 1.36 | [Ar] 3d1 4s2 | 3 | 1879
Ti | Titanium | Titan | transition | 47.867 | solid | 1941 | 3560 | 4.5 | 1.54 | [Ar] 3d2 4s2 | 4 3 2 | 1791
V | Vanadium | Vanadium | transition | 50.942 | solid | 2183 | 3680 | 6 | 1.63 | [Ar] 3d3 4s2 | 5 4 3 2 | 1801
Cr | Chromium | Chrom | transition | 51.996 | solid | 2180 | 2944 | 7.15 | 1.66 | [Ar] 3d5 4s1 | 6 3 2 | 1797
Mn | Manganese | Mangan | transition | 54.938 | solid | 1519 | 2334 | 7.3 | 1.55 | [Ar] 3d5 4s2 | 7 4 3 2 | 1774
Fe | Iron | Eisen | transition | 55.845 | solid | 1811 | 3134 | 7.874 | 1.83 | [Ar] 3d6 4s2 | 3 2 | -
Co | Cobalt | Cobalt | transition | 58.933 | solid | 1768 | 3200 | 8.86 | 1.88 | [Ar] 3d7 4s2 | 3 2 | 1735
Ni | Nickel | Nickel | transition | 58.693 | solid | 1728 | 3186 | 8.912 | 1.91 | [Ar] 3d8 4s2 | 3 2 | 1751
Cu | Copper | Kupfer | transition | 63.546 | solid | 1357.77 | 2835 | 8.933 | 1.9 | [Ar] 3d10 4s1 | 2 1 | -
Zn | Zinc | Zink | transition | 65.38 | solid | 692.68 | 1180 | 7.134 | 1.65 | [Ar] 3d10 4s2 | 2 | 1746
Ga | Gallium | Gallium | postTransition | 69.723 | solid | 302.91 | 2477 | 5.91 | 1.81 | [Ar] 3d10 4s2 4p1 | 3 | 1875
Ge | Germanium | Germanium | metalloid | 72.630 | solid | 1211.4 | 3106 | 5.323 | 2.01 | [Ar] 3d10 4s2 4p2 | 4 2 | 1886
As | Arsenic | Arsen | metalloid | 74.922 | solid | - | 887 | 5.776 | 2.18 | [Ar] 3d10 4s2 4p3 | 5 3 -3 | 1250
Se | Selenium | Selen | nonmetal | 78.971 | solid | 493.65 | 958 | 4.809 | 2.55 | [Ar] 3d10 4s2 4p4 | 6 4 -2 | 1817
Br | Bromine | Brom | halogen | 79.904 | liquid | 265.95 | 331.95 | 3.11 | 2.96 | [Ar] 3d10 4s2 4p5 | 5 1 -1 | 1826
Kr | Krypton | Krypton | nobleGas | 83.798 | gas | 115.79 | 119.93 | 0.003733 | 3 | [Ar] 3d10 4s2 4p6 | 0 | 1898
Rb | Rubidium | Rubidium | alkali | 85.468 | solid | 312.46 | 961 | 1.53 | 0.82 | [Kr] 5s1 | 1 | 1861
Sr | Strontium | Strontium | alkalineEarth | 87.62 | solid | 1050 | 1655 | 2.64 | 0.95 | [Kr] 5s2 | 2 | 1790
Y | Yttrium | Yttrium | transition | 88.906 | solid | 1795 | 3618 | 4.47 | 1.22 | [Kr] 4d1 5s2 | 3 | 1794
Zr | Zirconium | Zirconium | transition | 91.224 | solid | 2128 | 4682 | 6.52 | 1.33 | [Kr] 4d2 5s2 | 4 | 1789
Nb | Niobium | Niob | transition | 92.906 | solid | 2750 | 5017 | 8.57 | 1.6 | [Kr] 4d4 5s1 | 5 3 | 1801
Mo | Molybdenum | Molybdän | transition | 95.95 | solid | 2896 | 4912 | 10.2 | 2.16 | [Kr] 4d5 5s1 | 6 | 1778
Tc | Technetium | Technetium | transition | 97 | solid | 2430 | 4538 | 11 | 1.9 | [Kr] 4d5 5s2 | 7 6 4 | 1937
Ru | Ruthenium | Ruthenium | transition | 101.07 | solid | 2607 | 4423 | 12.1 | 2.2 | [Kr] 4d7 5s1 | 3 | 1827
Rh | Rhodium | Rhodium | transition | 102.91 | solid | 2237 | 3968 | 12.4 | 2.28 | [Kr] 4d8 5s1 | 3 | 1803
Pd | Palladium | Palladium | transition | 106.42 | solid | 1828.05 | 3236 | 12 | 2.2 | [Kr] 4d10 | 3 2 | 1803
Ag | Silver | Silber | transition | 107.87 | solid | 1234.93 | 2435 | 10.501 | 1.93 | [Kr] 4d10 5s1 | 1 | -
Cd | Cadmium | Cadmium | transition | 112.41 | solid | 594.22 | 1040 | 8.69 | 1.69 | [Kr] 4d10 5s2 | 2 | 1817
In | Indium | Indium | postTransition | 114.82 | solid | 429.75 | 2345 | 7.31 | 1.78 | [Kr] 4d10 5s2 5p1 | 3 | 1863
Sn | Tin | Zinn | postTransition | 118.71 | solid | 505.08 | 2875 | 7.287 | 1.96 | [Kr] 4d10 5s2 5p2 | 4 2 | -
Sb | Antimony | Antimon | metalloid | 121.76 | solid | 903.78 | 1860 | 6.685 | 2.05 | [Kr] 4d10 5s2 5p3 | 5 3 -3 | -
Te | Tellurium | Tellur | metalloid | 127.60 | solid | 722.66 | 1261 | 6.232 | 2.1 | [Kr] 4d10 5s2 5p4 | 6 4 -2 | 1782
I | Iodine | Iod | halogen | 126.90 | solid | 386.85 | 457.55 | 4.93 | 2.66 | [Kr] 4d10 5s2 5p5 | 7 5 1 -1 | 1811
Xe | Xenon | Xenon | nobleGas | 131.29 | gas | 161.36 | 165.03 | 0.005887 | 2.6 | [Kr] 4d10 5s2 5p6 | 0 | 1898
Cs | Cesium | Caesium | alkali | 132.91 | solid | 301.59 | 944 | 1.93 | 0.79 | [Xe] 6s1 | 1 | 1860
Ba | Barium | Barium | alkalineEarth | 137.33 | solid | 1000 | 2170 | 3.62 | 0.89 | [Xe] 6s2 | 2 | 1808
La | Lanthanum | Lanthan | lanthanide | 138.91 | solid | 1191 | 3737 | 6.15 | 1.1 | [Xe] 5d1 6s2 | 3 | 1839
Ce | Cerium | Cer | lanthanide | 140.12 | solid | 1071 | 3697 | 6.77 | 1.12 | [Xe] 4f1 5d1 6s2 | 4 3 | 1803
Pr | Praseodymium | Praseodym | lanthanide | 140.91 | solid | 1204 | 3793 | 6.77 | 1.13 | [Xe] 4f3 6s2 | 3 | 1885
Nd | Neodymium | Neodym | lanthanide | 144.24 | solid | 1294 | 3347 | 7.01 | 1.14 | [Xe] 4f4 6s2 | 3 | 1885
Pm | Promethium | Promethium | lanthanide | 145 | solid | 1315 | 3273 | 7.26 | - | [Xe] 4f5 6s2 | 3 | 1945
Sm | Samarium | Samarium | lanthanide | 150.36 | solid | 1347 | 2067 | 7.52 | 1.17 | [Xe] 4f6 6s2 | 3 2 | 1879
Eu | Europium | Europium | lanthanide | 151.96 | solid | 1095 | 1802 | 5.24 | - | [Xe] 4f7 6s2 | 3 2 | 1901
Gd | Gadolinium | Gadolinium | lanthanide | 157.25 | solid | 1586 | 3546 | 7.9 | 1.2 | [Xe] 4f7 5d1 6s2 | 3 | 1880
Tb | Terbium | Terbium | lanthanide | 158.93 | solid | 1629 | 3503 | 8.23 | - | [Xe] 4f9 6s2 | 3 | 1843
Dy | Dysprosium | Dysprosium | lanthanide | 162.50 | solid | 1685 | 2840 | 8.55 | 1.22 | [Xe] 4f10 6s2 | 3 | 1886
Ho | Holmium | Holmium | lanthanide | 164.93 | solid | 1747 | 2973 | 8.8 | 1.23 | [Xe] 4f11 6s2 | 3 | 1878
Er | Erbium | Erbium | lanthanide | 167.26 | solid | 1802 | 3141 | 9.07 | 1.24 | [Xe] 4f12 6s2 | 3 | 1843
Tm | Thulium | Thulium | lanthanide | 168.93 | solid | 1818 | 2223 | 9.32 | 1.25 | [Xe] 4f13 6s2 | 3 | 1879
Yb | Ytterbium | Ytterbium | lanthanide | 173.05 | solid | 1092 | 1469 | 6.9 | - | [Xe] 4f14 6s2 | 3 2 | 1878
Lu | Lutetium | Lutetium | lanthanide | 174.97 | solid | 1936 | 3675 | 9.84 | 1.27 | [Xe] 4f14 5d1 6s2 | 3 | 1907
Hf | Hafnium | Hafnium | transition | 178.49 | solid | 2506 | 4876 | 13.3 | 1.3 | [Xe] 4f14 5d2 6s2 | 4 | 1923
Ta | Tantalum | Tantal | transition | 180.95 | solid | 3290 | 5731 | 16.4 | 1.5 | [Xe] 4f14 5d3 6s2 | 5 | 1802
W | Tungsten | Wolfram | transition | 183.84 | solid | 3695 | 5828 | 19.3 | 2.36 | [Xe] 4f14 5d4 6s2 | 6 | 1783
Re | Rhenium | Rhenium | transition | 186.21 | solid | 3459 | 5869 | 20.8 | 1.9 | [Xe] 4f14 5d5 6s2 | 7 6 4 | 1925
Os | Osmium | Osmium | transition | 190.23 | solid | 3306 | 5285 | 22.57 | 2.2 | [Xe] 4f14 5d6 6s2 | 4 3 | 1803
Ir | Iridium | Iridium | transition | 192.22 | solid | 2719 | 4701 | 22.42 | 2.2 | [Xe] 4f14 5d7 6s2 | 4 3 | 1803
Pt | Platinum | Platin | transition | 195.08 | solid | 2041.55 | 4098 | 21.46 | 2.28 | [Xe] 4f14 5d9 6s1 | 4 2 | 1735
Au | Gold | Gold | transition | 196.97 | solid | 1337.33 | 3129 | 19.282 | 2.54 | [Xe] 4f14 5d10 6s1 | 3 1 | -
Hg | Mercury | Quecksilber | transition | 200.59 | liquid | 234.32 | 629.88 | 13.5336 | 2 | [Xe] 4f14 5d10 6s2 | 2 1 | -
Tl | Thallium | Thallium | postTransition | 204.38 | solid | 577 | 1746 | 11.8 | 1.62 | [Xe] 4f14 5d10 6s2 6p1 | 3 1 | 1861
Pb | Lead | Blei | postTransition | 207.2 | solid | 600.61 | 2022 | 11.342 | 2.33 | [Xe] 4f14 5d10 6s2 6p2 | 4 2 | -
Bi | Bismuth | Bismut | postTransition | 208.98 | solid | 544.55 | 1837 | 9.807 | 2.02 | [Xe] 4f14 5d10 6s2 6p3 | 5 3 | 1753
Po | Polonium | Polonium | metalloid | 209 | solid | 527 | 1235 | 9.32 | 2 | [Xe] 4f14 5d10 6s2 6p4 | 4 2 | 1898
At | Astatine | Astat | halogen | 210 | solid | 575 | - | 7 | 2.2 | [Xe] 4f14 5d10 6s2 6p5 | 7 5 3 1 -1 | 1940
Rn | Radon | Radon | nobleGas | 222 | gas | 202 | 211.45 | 0.00973 | - | [Xe] 4f14 5d10 6s2 6p6 | 0 | 1900
Fr | Francium | Francium | alkali | 223 | solid | 300 | - | - | 0.7 | [Rn] 7s1 | 1 | 1939
Ra | Radium | Radium | alkalineEarth | 226 | solid | 973 | 1413 | 5 | 0.9 | [Rn] 7s2 | 2 | 1898
Ac | Actinium | Actinium | actinide | 227 | solid | 1324 | 3471 | 10.07 | 1.1 | [Rn] 6d1 7s2 | 3 | 1899
Th | Thorium | Thorium | actinide | 232.04 | solid | 2023 | 5061 | 11.72 | 1.3 | [Rn] 6d2 7s2 | 4 | 1828
Pa | Protactinium | Protactinium | actinide | 231.04 | solid | 1845 | - | 15.37 | 1.5 | [Rn] 5f2 6d1 7s2 | 5 4 | 1913
U | Uranium | Uran | actinide | 238.03 | solid | 1408 | 4404 | 18.95 | 1.38 | [Rn] 5f3 6d1 7s2 | 6 5 4 3 | 1789
Np | Neptunium | Neptunium | actinide | 237 | solid | 917 | 4175 | 20.25 | 1.36 | [Rn] 5f4 6d1 7s2 | 6 5 4 3 | 1940
Pu | Plutonium | Plutonium | actinide | 244 | solid | 913 | 3501 | 19.84 | 1.28 | [Rn] 5f6 7s2 | 6 5 4 3 | 1940
Am | Americium | Americium | actinide | 243 | solid | 1449 | 2284 | 13.69 | 1.3 | [Rn] 5f7 7s2 | 6 5 4 3 | 1944
Cm | Curium | Curium | actinide | 247 | solid | 1618 | 3400 | 13.51 | 1.3 | [Rn] 5f7 6d1 7s2 | 3 | 1944
Bk | Berkelium | Berkelium | actinide | 247 | solid | 1323 | - | 14 | 1.3 | [Rn] 5f9 7s2 | 4 3 | 1949
Cf | Californium | Californium | actinide | 251 | solid | 1173 | - | - | 1.3 | [Rn] 5f10 7s2 | 3 | 1950
Es | Einsteinium | Einsteinium | actinide | 252 | solid | 1133 | - | - | 1.3 | [Rn] 5f11 7s2 | 3 | 1952
Fm | Fermium | Fermium | actinide | 257 | solid | 1800 | - | - | 1.3 | [Rn] 5f12 7s2 | 3 | 1952
Md | Mendelevium | Mendelevium | actinide | 258 | solid | 1100 | - | - | 1.3 | [Rn] 5f13 7s2 | 3 2 | 1955
No | Nobelium | Nobelium | actinide | 259 | solid | 1100 | - | - | 1.3 | [Rn] 5f14 7s2 | 3 2 | 1957
Lr | Lawrencium | Lawrencium | actinide | 266 | solid | 1900 | - | - | 1.3 | [Rn] 5f14 6d1 7s2 | 3 | 1961
Rf | Rutherfordium | Rutherfordium | transition | 267 | - | - | - | - | - | [Rn] 5f14 6d2 7s2 | 4 | 1964
Db | Dubnium | Dubnium | transition | 268 | - | - | - | - | - | [Rn] 5f14 6d3 7s2 | 5 4 3 | 1967
Sg | Seaborgium | Seaborgium | transition | 269 | - | - | - | - | - | [Rn] 5f14 6d4 7s2 | 6 5 4 3 0 | 1974
Bh | Bohrium | Bohrium | transition | 270 | - | - | - | - | - | [Rn] 5f14 6d5 7s2 | 7 5 4 3 | 1976
Hs | Hassium | Hassium | transition | 271 | - | - | - | - | - | [Rn] 5f14 6d6 7s2 | 8 6 5 4 3 2 | 1984
Mt | Meitnerium | Meitnerium | transition | 278 | - | - | - | - | - | [Rn] 5f14 6d7 7s2 | 9 8 6 4 3 1 | 1982
Ds | Darmstadtium | Darmstadtium | transition | 281 | - | - | - | - | - | [Rn] 5f14 6d8 7s2 | 8 6 4 2 0 | 1994
Rg | Roentgenium | Roentgenium | transition | 282 | - | - | - | - | - | [Rn] 5f14 6d9 7s2 | 5 3 1 -1 | 1994
Cn | Copernicium | Copernicium | transition | 285 | - | - | - | - | - | [Rn] 5f14 6d10 7s2 | 2 1 0 | 1996
Nh | Nihonium | Nihonium | postTransition | 286 | - | - | - | - | - | [Rn] 5f14 6d10 7s2 7p1 | - | 2004
Fl | Flerovium | Flerovium | postTransition | 289 | - | - | - | - | - | [Rn] 5f14 6d10 7s2 7p2 | - | 1998
Mc | Moscovium | Moscovium | postTransition | 290 | - | - | - | - | - | [Rn] 5f14 6d10 7s2 7p3 | - | 2003
Lv | Livermorium | Livermorium | postTransition | 293 | - | - | - | - | - | [Rn] 5f14 6d10 7s2 7p4 | - | 2000
Ts | Tennessine | Tenness | halogen | 294 | - | - | - | - | - | [Rn] 5f14 6d10 7s2 7p5 | - | 2010
Og | Oganesson | Oganesson | nobleGas | 294 | - | - | - | - | - | [Rn] 5f14 6d10 7s2 7p6 | - | 2006
`;

/** These turn from solid into gas; the figure for boiling is about that. */
const SUBLIMING = ["C", "As"];
/** Nobody could measure how the electrons of these are arranged. */
const LAST_MEASURED = 108;

export type ChemicalElement = ReturnType<typeof toElement>;

function toElement(line: string, index: number) {
  const [
    symbol = "",
    en = "",
    de = "",
    kind,
    mass = "",
    state,
    melts,
    boils,
    density,
    electronegativity,
    electrons = "",
    oxidationStates = "",
    discovered,
  ] = line.split(" | ");
  const number = index + 1;
  return {
    number,
    symbol,
    names: { en, de },
    kind: kind as ElementKind,
    /** Without a point it is a mass number. */
    mass,
    /** Unknown if there were never enough atoms to see. */
    state: state === "-" ? undefined : (state as "solid" | "liquid" | "gas"),
    melts: toNumber(melts),
    boils: toNumber(boils),
    sublimes: SUBLIMING.includes(symbol),
    density: toNumber(density),
    electronegativity: toNumber(electronegativity),
    electrons,
    arePredicted: number > LAST_MEASURED,
    oxidationStates:
      oxidationStates === "-" ? [] : oxidationStates.split(" ").map(Number),
    discovered: toNumber(discovered),
    ...placeOf(number),
  };
}

function toNumber(text: string | undefined) {
  return text && text !== "-" ? Number(text) : undefined;
}

/** The last element of each period, which is a noble gas. */
const ENDS = [0, 2, 10, 18, 36, 54, 86, 118];
/** The two rows below the table, and the period they belong to. */
const SERIES = [
  { first: 57, last: 71, period: 6, row: 9 },
  { first: 89, last: 103, period: 7, row: 10 },
];

/** Where an element stands. Row 8 is the gap above the two series. */
function placeOf(number: number) {
  const series = SERIES.find(
    ({ first, last }) => number >= first && number <= last,
  );
  if (series) {
    return {
      period: series.period,
      group: undefined,
      row: series.row,
      column: number - series.first + 3,
    };
  }

  const period = ENDS.findIndex((end) => number <= end);
  const start = number - (ENDS[period - 1] ?? 0);
  const fromEnd = (ENDS[period] ?? 0) - number;
  // The first two stand on the left, helium and the rest on the right.
  const group = start <= 2 && number !== 2 ? start : 18 - fromEnd;
  return { period, group, row: period, column: group };
}

export const ELEMENTS = TABLE.trim().split("\n").map(toElement);

function simplify(text: string) {
  return text.normalize("NFKC").trim().toLowerCase();
}

/** Other ways to write some of the names. */
const OTHER_NAMES: Record<string, string> = {
  aluminium: "Al",
  caesium: "Cs",
  sulphur: "S",
  cäsium: "Cs",
  jod: "I",
  kalzium: "Ca",
  kobalt: "Co",
  kadmium: "Cd",
  silizium: "Si",
  wismut: "Bi",
  zirkonium: "Zr",
  cerium: "Ce",
  zer: "Ce",
};

/**
 * The elements that fit what somebody types: a symbol, a number, or a part of
 * a name in either language. The best one is first.
 */
export function findElements(search: string): ChemicalElement[] {
  const text = simplify(search);
  if (!text) return [];
  if (/^\d+$/u.test(text)) {
    return ELEMENTS.filter(({ number }) => number === Number(text));
  }

  const others = Object.entries(OTHER_NAMES)
    .filter(([name]) => name.startsWith(text))
    .map(([, symbol]) => symbol);
  const rank = ({ names, symbol }: ChemicalElement) => {
    if (simplify(symbol) === text) return 0;
    const all = Object.values(names).map(simplify);
    if (all.includes(text)) return 1;
    if (others.includes(symbol)) return 2;
    if (all.some((name) => name.startsWith(text))) return 2;
    return all.some((name) => name.includes(text)) ? 3 : 4;
  };
  return ELEMENTS.map((element) => ({ element, order: rank(element) }))
    .filter(({ order }) => order < 4)
    .sort((one, other) => one.order - other.order)
    .map(({ element }) => element);
}

/** The next element in a direction, over gaps in the table. */
export function neighborOf(
  { column, row }: ChemicalElement,
  key: string,
): ChemicalElement | undefined {
  const isRowMove = key === "ArrowUp" || key === "ArrowDown";
  const step = key === "ArrowDown" || key === "ArrowRight" ? 1 : -1;
  const distanceTo = (element: ChemicalElement) =>
    step * (isRowMove ? element.row - row : element.column - column);
  return ELEMENTS.filter((element) =>
    isRowMove ? element.column === column : element.row === row,
  )
    .filter((element) => distanceTo(element) > 0)
    .sort((one, other) => distanceTo(one) - distanceTo(other))[0];
}
