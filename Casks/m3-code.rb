cask "m3-code" do
  version "0.1.78"
  sha256 "f750f8385b67c8d88c793015136beb9704d9626118d1ba60f30a66292a13f948"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
