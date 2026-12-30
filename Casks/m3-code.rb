cask "m3-code" do
  version "0.1.86"
  sha256 "106d2d14f53f611c2692377a52e4e1b1000da26cf53d531a6e90565e3070ebb8"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
