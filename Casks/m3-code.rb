cask "m3-code" do
  version "0.1.63"
  sha256 "f32ab25e69d1a03f741501e91dc4c821def398ed474d5d90b99880b4c8261961"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
