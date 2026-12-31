cask "m3-code" do
  version "0.1.89"
  sha256 "cc5bec8ea9eb31a1d4b9c2f438e4a38cfdc7628d8ff4962edc194999adb04983"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
