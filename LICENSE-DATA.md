# Directory data license

The compiled register in `data/directory.json` is **adapted material**
under [Creative Commons Attribution-ShareAlike 4.0 International](https://creativecommons.org/licenses/by-sa/4.0/).

## Attribution

This dataset is adapted from:

1. **Real-World Onion Sites** by Alec Muffett, licensed CC BY-SA.
   Source: https://github.com/alecmuffett/real-world-onion-sites
2. The public **SecureDrop directory** published by Freedom of the Press
   Foundation. Source: https://securedrop.org/directory/ and
   https://securedrop.org/api/v1/directory/

## Changes made

The source lists were restructured into a machine-readable JSON register
with grouped categories, language-edition families, proof-kind labels,
and metadata used by OnionSignet's client-side mirror check. Some language
editions inherit an official announcement URL already cited for the same
organization in the source list. Optional Onion-Location header notes, when
present, were read from the *clearnet* proof URLs already cited in those
lists.

## ShareAlike

If you remix or build on `data/directory.json`, you must distribute your
adaptation under CC BY-SA 4.0 (or a compatible license) and credit the
authors above and OnionSignet.

The application code in this repository (HTML, CSS, JavaScript, tests, and
build scripts) is separately licensed under the MIT License. See `LICENSE`.
