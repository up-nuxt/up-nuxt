export default {
  hooks: {
    'mkdist:entry:options'(
      _context: unknown,
      _entry: unknown,
      options: { addRelativeDeclarationExtensions?: boolean },
    ) {
      // NodeNext source specifiers already have their ESM extensions.
      options.addRelativeDeclarationExtensions = false
    },
  },
}
