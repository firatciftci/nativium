struct Owner {
  private var current: ObjectIdentifier?

  mutating func take(_ next: AnyObject) {
    current = ObjectIdentifier(next)
  }

  mutating func leave(_ last: AnyObject) -> Bool {
    guard current == ObjectIdentifier(last) else { return false }
    current = nil
    return true
  }
}
